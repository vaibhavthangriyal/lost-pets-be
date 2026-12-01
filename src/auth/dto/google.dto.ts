import { IsString, Length } from 'class-validator';

export class GoogleSignInDto {
  @IsString()
  @Length(1, 4096)
  credential: string;
}
