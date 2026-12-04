import {
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Request, Response } from 'express';
import { AuthenticatedGuard, PermissionsGuard } from './guards';
import { GetUserInfo, Permissions } from './decorators';
import { Role } from 'generated/prisma/enums';
import type { SessionUser } from '@app/models';
import { UserService } from '../user/user.service';
import { OAuthCallbackFilter } from './oauth-callback.filter';

@Controller('auth')
export class AuthController {
  constructor(private readonly userService: UserService) {}

  // ==================== GOOGLE OAUTH ====================

  @Get('google')
  @UseGuards(AuthGuard('google'))
  async googleAuth() {
    // Passport automatically redirects to Google
  }

  @Get('google/callback')
  @UseGuards(AuthGuard('google'))
  @UseFilters(OAuthCallbackFilter)
  async googleAuthCallback(@Req() req: Request, @Res() res: Response) {
    return this.finishLogin(req, res);
  }

  // ==================== MICROSOFT OAUTH ====================

  @Get('microsoft')
  @UseGuards(AuthGuard('microsoft'))
  async microsoftAuth() {
    // Passport automatically redirects to Microsoft
  }

  @Get('microsoft/callback')
  @UseGuards(AuthGuard('microsoft'))
  @UseFilters(OAuthCallbackFilter)
  async microsoftAuthCallback(@Req() req: Request, @Res() res: Response) {
    return this.finishLogin(req, res);
  }

  // ==================== GITHUB OAUTH ====================

  @Get('github')
  @UseGuards(AuthGuard('github'))
  async githubAuth() {
    // Passport automatically redirects to GitHub
  }

  @Get('github/callback')
  @UseGuards(AuthGuard('github'))
  @UseFilters(OAuthCallbackFilter)
  async githubAuthCallback(@Req() req: Request, @Res() res: Response) {
    return this.finishLogin(req, res);
  }

  /**
   * Explicitly login user to save in session, then send them back to where
   * they started (session.returnTo, captured from `?next=` on the entry
   * route) or the dashboard. keepSessionInfo preserves returnTo across
   * passport's session regeneration.
   */
  private finishLogin(req: Request, res: Response) {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication failed' });
    }
    req.login(req.user, { session: true, keepSessionInfo: true }, async (err) => {
      if (err) {
        return res.status(500).json({ message: 'Error logging in' });
      }
      if (req.user) {
        await this.userService.saveUserSession(
          (req.user as any).id,
          req.sessionID,
        );
      }
      const returnTo = req.session.returnTo ?? '/';
      delete req.session.returnTo;
      res.redirect(returnTo);
    });
  }

  // ==================== SESSION MANAGEMENT ====================

  /**
   * POST so another site cannot sign the user out (the cross-site guard
   * refuses a foreign Origin); the page navigates home itself.
   */
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res() res: Response) {
    if (req.user && (req.user as any).id) {
      await this.userService.removeUserSession(
        (req.user as any).id,
        req.sessionID,
      );
    }
    req.logout((err) => {
      if (err) {
        return res.status(500).json({ message: 'Error logging out' });
      }
      req.session.destroy((err) => {
        if (err) {
          return res.status(500).json({ message: 'Error destroying session' });
        }
        res.clearCookie('domotic.sh'); // session cookie name from main.ts
        res.status(204).end();
      });
    });
  }

  @Get('me')
  @UseGuards(AuthenticatedGuard)
  async getCurrentUser(@GetUserInfo() user: SessionUser) {
    // Return current user from session
    return {
      user,
    };
  }

  @Get('test-permissions')
  @Permissions([Role.ADMIN])
  @UseGuards(AuthenticatedGuard, PermissionsGuard)
  async testPermissions(@GetUserInfo() user: SessionUser) {
    return {
      user,
    };
  }
}
