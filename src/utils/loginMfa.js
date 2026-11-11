export const loginMfaMethods = {
  email: 'Email code',
  google: 'Google Authenticator',
  microsoft: 'Microsoft Authenticator',
  phone: 'Phone (SMS)',
};

export const isAuthenticatorApp = method => method === 'google' || method === 'microsoft';
