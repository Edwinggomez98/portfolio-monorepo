import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/** Contrato de listados paginados (PLAN_REFORMA_ERP §5.4). */
export class PaginationQueryDto {
  @ApiPropertyOptional({ default: 50, maximum: 200, description: 'Tamaño de página (1-200)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({ default: 0, description: 'Desplazamiento' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}
