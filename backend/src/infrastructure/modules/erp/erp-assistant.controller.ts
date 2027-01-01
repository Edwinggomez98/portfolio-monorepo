import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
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
import { CurrentUser, ErpUserContext } from '../../guards/current-user.decorator';
import { AssistantUseCase } from '../../../application/use-cases/assistant/assistant.use-case';
import { AssistantRateLimitError } from '../../../application/use-cases/assistant/assistant-rate-limiter';
import { LlmUnavailableError } from '../../../application/ports/output/llm-client.port';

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

@ApiTags('erp/assistant')
@ApiBearerAuth()
@Controller('erp/assistant')
@UseGuards(ErpAuthGuard, ErpCsrfGuard)
export class ErpAssistantController {
  constructor(private readonly assistant: AssistantUseCase) {}

  @Post('chat')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Asistente de solo lectura (herramientas acotadas, sin escrituras)' })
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
}
