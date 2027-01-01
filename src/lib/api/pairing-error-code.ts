export enum PairingErrorCode {
  Timeout = 'TIMEOUT',
  Rejected = 'REJECTED',
  PasswordRequired = 'PASSWORD_REQUIRED',
  InvalidPassword = 'INVALID_PASSWORD',
  PeerIdentityChanged = 'PEER_IDENTITY_CHANGED',
  TooManyLoginAttempts = 'TOO_MANY_LOGIN_ATTEMPTS',
  InternalError = 'INTERNAL_ERROR',
}
