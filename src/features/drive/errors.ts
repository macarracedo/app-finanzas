// Kept apart from driveApi.ts so the session's error formatter can recognise
// Drive errors without pulling the Drive client into the main bundle.
export type DriveErrorCode =
  | 'noGoogleAccount'
  | 'popupClosed'
  | 'popupBlocked'
  | 'accountMismatch'
  | 'noToken'
  | 'notConnected'
  | 'expired'
  | 'scopeDenied'
  | 'apiDisabled'
  | 'notFound'
  | 'tooLarge'
  | 'generic';

export class DriveError extends Error {
  readonly code: DriveErrorCode;
  readonly detail: string;

  constructor(code: DriveErrorCode, detail = '') {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'DriveError';
    this.code = code;
    this.detail = detail;
  }
}
