import { Type } from 'class-transformer';
import { IsObject, registerDecorator, ValidateNested } from 'class-validator';
import { isAuthSecret, isPublicKey, isPushEndpoint } from './push-devices';

const Is = (validate: (value: unknown) => boolean, message: string) => (target: object, propertyName: string) =>
  registerDecorator({ name: message, target: target.constructor, propertyName, options: { message }, validator: { validate } });

export class PushKeysDto {
  @Is(isPublicKey, 'keys.p256dh must be a P-256 public key')
  p256dh: string;

  @Is(isAuthSecret, 'keys.auth must be 16 bytes')
  auth: string;
}

/** A browser's push subscription, as PushSubscription.toJSON() gives it. */
export class AddDeviceDto {
  @Is(isPushEndpoint, 'This browser uses a push service that is not supported')
  endpoint: string;

  @IsObject() @ValidateNested() @Type(() => PushKeysDto)
  keys: PushKeysDto;
}
