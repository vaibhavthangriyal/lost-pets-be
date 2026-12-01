import { Body, Controller, Get, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import { RequestOtpDto, VerifyOtpDto } from '../dto/otp.dto';
import { GoogleSignInDto } from '../dto/google.dto';
import { AppleSignInDto } from '../dto/apple.dto';
import { UpdateProfileDto } from '../dto/profile.dto';
import { AuthGuard } from '../guards/auth.guard';
import { AUTH_ROUTES } from '../routes/auth.routes';
import { AuthService } from '../services/auth.service';
import { RequestWithId } from '../../logging/request-context.middleware';
import { GoogleAuthService } from '../services/google-auth.service';
import { AppleAuthService } from '../services/apple-auth.service';

@Controller(AUTH_ROUTES.base)
export class AuthController {
  constructor(private auth: AuthService, private googleAuth: GoogleAuthService, private appleAuth: AppleAuthService) {}
  @Post(AUTH_ROUTES.requestOtp) @Throttle({ default: { limit: 5, ttl: 60000 } })
  request(@Req() req: RequestWithId, @Body() dto: RequestOtpDto) {
    return this.auth.requestCode(dto, { requestId: req.requestId, contextId: randomUUID() });
  }
  @Post(AUTH_ROUTES.verifyOtp) @Throttle({ default: { limit: 10, ttl: 60000 } }) verify(@Body() dto: VerifyOtpDto) { return this.auth.verify(dto); }
  @Post(AUTH_ROUTES.google) @Throttle({ default: { limit: 10, ttl: 60000 } }) async google(@Body() dto: GoogleSignInDto) { return this.auth.verifyGoogle(await this.googleAuth.verifyCredential(dto.credential)); }
  @Post(AUTH_ROUTES.apple) @Throttle({ default: { limit: 10, ttl: 60000 } }) async apple(@Body() dto: AppleSignInDto) { return this.auth.verifyApple(await this.appleAuth.verifyCredential(dto.credential, dto.displayName)); }
  @Get(AUTH_ROUTES.me) @UseGuards(AuthGuard) profile(@Req() req: any) { return this.auth.profile(req.user.id); }
  @Patch(AUTH_ROUTES.me) @UseGuards(AuthGuard) updateProfile(@Req() req: any, @Body() dto: UpdateProfileDto) { return this.auth.updateProfile(req.user.id, dto); }
}
