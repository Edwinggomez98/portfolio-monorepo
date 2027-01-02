import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { ErpAuthGuard } from '../../guards/erp-auth.guard';
import { ErpCsrfGuard } from '../../guards/erp-csrf.guard';
import { Roles } from '../../guards/roles.decorator';
import { CurrentUser, ErpUserContext } from '../../guards/current-user.decorator';
import { AssistantUseCase } from '../../../application/use-cases/assistant/assistant.use-case';
import { AssistantConfirmUseCase } from '../../../application/use-cases/assistant/assistant-confirm.use-case';
import { AssistantRateLimitError } from '../../../application/use-cases/assistant/assistant-rate-limiter';
import {
  AssistantForbiddenError,
  ProposalInvalidError,
} from '../../../application/use-cases/assistant/assistant-proposals';
import { LlmUnavailableError } from '../../../application/ports/output/llm-client.port';
import { buildErpConfig } from '../../config/erp.config';
import { ErpAuditQueueService } from './erp-audit-queue.service';

export class AssistantMessageDto {
  @ApiProperty({ enum: ['user', 'assistant'] })
  @IsIn(['user', 'assistant'])
  role: 'user' | 'assistant';

  @ApiProperty({ example: '¿Qué productos tienen poco stock?' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  content: string;
}

export class AssistantChatDto {
  @ApiProperty({ type: [AssistantMessageDto], description: 'Últimos mensajes (máx. 10)' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => AssistantMessageDto)
  messages: AssistantMessageDto[];
}

export class ConfirmProposalDto {
  @ApiProperty({ description: 'Token firmado devuelto por /assistant/chat' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  token: string;
}

@ApiTags('erp/assistant')
@ApiBearerAuth()
@Controller('erp/assistant')
@UseGuards(ErpAuthGuard, ErpCsrfGuard)
export class ErpAssistantController {
  private readonly erp;

  constructor(
    private readonly assistant: AssistantUseCase,
    private readonly confirmAction: AssistantConfirmUseCase,
    private readonly audit: ErpAuditQueueService,
    config: ConfigService,
  ) {
    this.erp = buildErpConfig(config);
  }

  @Post('chat')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Asistente: consultas y propuestas firmadas de escritura (sin ejecutar cambios)',
  })
  async chat(@Body() body: AssistantChatDto, @CurrentUser() user: ErpUserContext) {
    try {
      return await this.assistant.chat({ messages: body.messages, userId: user.id });
    } catch (error) {
      if (error instanceof AssistantRateLimitError) {
        throw new HttpException(
          {
            statusCode: HttpStatus.TOO_MANY_REQUESTS,
            error: 'TooManyRequests',
            message: error.message,
            retryAfterSeconds: error.retryAfterSeconds,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      if (error instanceof LlmUnavailableError) {
        throw new ServiceUnavailableException(error.message);
      }
      throw error;
    }
  }

  @Post('confirm')
  @Roles('admin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Confirmar propuesta firmada del asistente (solo admin, idempotente por token)',
  })
  async confirm(@Body() body: ConfirmProposalDto, @CurrentUser() user: ErpUserContext) {
    try {
      const result = await this.confirmAction.confirm({
        token: body.token,
        userId: user.id,
        role: user.role,
        taxRateBps: Math.round(this.erp.taxRate * 100),
      });
      if (result.action === 'crear_producto') {
        const created = result.product;
        await this.audit.record({
          userId: user.id,
          action: 'PRODUCT_CREATE',
          entity: 'product',
          entityId: created.id,
          payload: {
            sku: created.sku,
            priceCents: created.priceCents,
            stock: created.stock,
            source: 'assistant',
          },
        });
        this.audit.kick();
      }
      return result;
    } catch (error) {
      if (error instanceof ProposalInvalidError) {
        throw new BadRequestException({
          statusCode: HttpStatus.BAD_REQUEST,
          error: 'InvalidProposal',
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
        });
      }
      if (error instanceof AssistantForbiddenError) {
        throw new ForbiddenException(error.message);
      }
      if (error instanceof LlmUnavailableError) {
        throw new ServiceUnavailableException(error.message);
      }
      throw error;
    }
  }
}
