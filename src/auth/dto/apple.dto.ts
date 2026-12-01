import { IsOptional, IsString, Length, MaxLength } from 'class-validator';

export class AppleSignInDto {
  @IsString()
  @Length(1, 4096)
  credential: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  displayName?: string;
}
