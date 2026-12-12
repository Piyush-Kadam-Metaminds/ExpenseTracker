import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { Public } from '../common/decorators';
import { ApprovalLinksService } from './approval-links.service';

export class ApprovalLinkDto {
  @IsString() @IsNotEmpty() @MaxLength(200)
  token: string;
}

/**
 * Approving from an email without signing in. Opening the link only reads the claim: mail
 * scanners open every link they see, so nothing is decided until the person presses Approve.
 */
@Public()
@Controller('approval-links')
export class ApprovalLinksController {
  constructor(private readonly links: ApprovalLinksService) {}

  @Post('view')
  @HttpCode(200)
  view(@Body() dto: ApprovalLinkDto) {
    return this.links.view(dto.token);
  }

  @Post('approve')
  @HttpCode(200)
  approve(@Body() dto: ApprovalLinkDto) {
    return this.links.approve(dto.token);
  }
}
