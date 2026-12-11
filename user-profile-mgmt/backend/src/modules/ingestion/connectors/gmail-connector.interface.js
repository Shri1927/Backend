import { ImapGmailAdapter } from './gmail-imap.adapter.js';
import { AppError } from '../../../middleware/errorHandler.js';

/**
 * Factory creating a read-only Gmail connector for a configured account.
 * Supports IMAP App Password initially; structured for future Gmail API OAuth.
 *
 * @param {object} opts
 * @param {'IMAP_APP_PASSWORD'|'GMAIL_OAUTH'} opts.authMethod
 * @param {string} opts.gmailAddress
 * @param {string} opts.secret - Decrypted App Password or OAuth refresh token
 * @param {Function} [opts.clientFactory] - Optional IMAP client factory for tests
 */
export function createGmailConnector({ authMethod, gmailAddress, secret, clientFactory }) {
  if (authMethod === 'IMAP_APP_PASSWORD') {
    return new ImapGmailAdapter({ gmailAddress, appPassword: secret, clientFactory });
  }
  if (authMethod === 'GMAIL_OAUTH') {
    throw new AppError(
      'Gmail API OAuth adapter is not configured in this deployment. Use IMAP_APP_PASSWORD.',
      501,
      'OAUTH_NOT_IMPLEMENTED',
    );
  }
  throw new AppError(`Unsupported Gmail auth method: ${authMethod}`, 400, 'UNSUPPORTED_AUTH_METHOD');
}
