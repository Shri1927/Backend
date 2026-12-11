import path from 'node:path';
import { ImapFlow } from 'imapflow';

function sanitizeFilename(raw) {
  const base = path.basename(String(raw || 'attachment.zip')).replace(/[^a-zA-Z0-9._-]/g, '_');
  return base || 'attachment.zip';
}

function matchesPattern(value, pattern) {
  const p = String(pattern || '').trim();
  if (!p) return true;
  if (p.startsWith('/') && p.lastIndexOf('/') > 0) {
    const lastSlash = p.lastIndexOf('/');
    const body = p.slice(1, lastSlash);
    const flags = p.slice(lastSlash + 1) || 'i';
    try {
      return new RegExp(body, flags).test(String(value || ''));
    } catch {
      // Fall back to substring check
    }
  }
  // Support simple glob * or substring
  if (p.includes('*')) {
    const escaped = p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    return new RegExp(`^${escaped}$`, 'i').test(String(value || ''));
  }
  return String(value || '').toLowerCase().includes(p.toLowerCase());
}

function extractZipParts(bodyStructure, prefix = '') {
  if (!bodyStructure) return [];
  const parts = [];
  if (Array.isArray(bodyStructure.childNodes) && bodyStructure.childNodes.length > 0) {
    bodyStructure.childNodes.forEach((child, idx) => {
      const partId = child.part || (prefix ? `${prefix}.${idx + 1}` : `${idx + 1}`);
      parts.push(...extractZipParts(child, partId));
    });
    return parts;
  }

  const dispName =
    bodyStructure.dispositionParameters?.filename ||
    bodyStructure.parameters?.name ||
    '';
  const mime = `${bodyStructure.type || ''}/${bodyStructure.subtype || ''}`.toLowerCase();
  const isZip =
    mime === 'application/zip' ||
    mime === 'application/x-zip-compressed' ||
    dispName.toLowerCase().endsWith('.zip');

  if (isZip) {
    parts.push({
      partId: bodyStructure.part || prefix || '1',
      filename: sanitizeFilename(dispName),
      size: Number(bodyStructure.size || 0),
      mime,
    });
  }
  return parts;
}

export class ImapGmailAdapter {
  constructor({
    gmailAddress,
    appPassword,
    host = 'imap.gmail.com',
    port = 993,
    connectionTimeoutMs = 15000,
    clientFactory = null,
  }) {
    this.gmailAddress = gmailAddress;
    this.appPassword = appPassword;
    this.host = host;
    this.port = port;
    this.connectionTimeoutMs = connectionTimeoutMs;
    this.clientFactory = clientFactory;
  }

  _buildClient() {
    if (this.clientFactory) {
      return this.clientFactory({
        host: this.host,
        port: this.port,
        secure: true,
        auth: { user: this.gmailAddress, pass: this.appPassword },
      });
    }
    return new ImapFlow({
      host: this.host,
      port: this.port,
      secure: true,
      auth: {
        user: this.gmailAddress,
        pass: this.appPassword,
      },
      logger: false,
      connectionTimeout: this.connectionTimeoutMs,
      greetingTimeout: this.connectionTimeoutMs,
      socketTimeout: 30000,
    });
  }

  async _withReadOnlyMailbox(mailbox, fn) {
    const client = this._buildClient();
    await client.connect();
    let lock;
    try {
      lock = await client.getMailboxLock(mailbox, { readOnly: true });
      return await fn(client);
    } finally {
      if (lock) {
        try {
          lock.release();
        } catch {
          // ignore release errors
        }
      }
      await client.logout().catch(() => {});
    }
  }

  async testConnection() {
    const client = this._buildClient();
    try {
      await client.connect();
      const lock = await client.getMailboxLock('INBOX', { readOnly: true });
      const uidValidity = client.mailbox?.uidValidity ? String(client.mailbox.uidValidity) : null;
      const exists = Number(client.mailbox?.exists || 0);
      lock.release();
      return { ok: true, mailbox: 'INBOX', uidValidity, exists };
    } finally {
      await client.logout().catch(() => {});
    }
  }

  /**
   * Fetch matching emails (both read & unread) and download ZIP attachments.
   * Never marks emails read, moves, or deletes them.
   */
  async fetchMatchingMessages({
    mailbox = 'INBOX',
    authorizedSenders = [],
    subjectPattern = '',
    attachmentPattern = '*.zip',
    lastUidValidity = null,
    lastProcessedUid = null,
    sinceDate = null,
    maxAttachmentBytes = 25 * 1024 * 1024,
  }) {
    const normalizedSenders = authorizedSenders
      .map((s) => String(s).trim().toLowerCase())
      .filter(Boolean);

    return this._withReadOnlyMailbox(mailbox, async (client) => {
      const currentUidValidity = String(client.mailbox?.uidValidity || '1');
      const uidValidityChanged =
        lastUidValidity !== null && String(lastUidValidity) !== currentUidValidity;
      const effectiveLastUid = uidValidityChanged ? 0 : Number(lastProcessedUid || 0);

      const searchCriteria = {};
      if (sinceDate) {
        searchCriteria.since = new Date(sinceDate);
      }
      if (effectiveLastUid > 0) {
        searchCriteria.uid = `${effectiveLastUid + 1}:*`;
      } else if (!sinceDate) {
        searchCriteria.all = true;
      }

      const uids = await client.search(searchCriteria, { uid: true });
      const filteredUids = uids.filter((u) => Number(u) > effectiveLastUid).sort((a, b) => a - b);

      const messages = [];
      let highestUid = effectiveLastUid;

      for (const uid of filteredUids) {
        if (uid > highestUid) highestUid = uid;
        const msg = await client.fetchOne(
          String(uid),
          { uid: true, envelope: true, bodyStructure: true },
          { uid: true },
        );
        if (!msg) continue;

        const senderAddr = (msg.envelope?.from?.[0]?.address || '').trim().toLowerCase();
        if (normalizedSenders.length > 0 && !normalizedSenders.includes(senderAddr)) {
          continue;
        }
        const subject = msg.envelope?.subject || '';
        if (!matchesPattern(subject, subjectPattern)) {
          continue;
        }

        const zipParts = extractZipParts(msg.bodyStructure).filter((part) =>
          matchesPattern(part.filename, attachmentPattern),
        );
        if (zipParts.length === 0) continue;

        const attachments = [];
        for (const part of zipParts) {
          if (part.size > maxAttachmentBytes) {
            attachments.push({
              partId: part.partId,
              filename: part.filename,
              byteSize: part.size,
              oversized: true,
              buffer: null,
            });
            continue;
          }
          const dl = await client.download(String(uid), part.partId, { uid: true });
          const chunks = [];
          let total = 0;
          let exceeded = false;
          for await (const chunk of dl.content) {
            total += chunk.length;
            if (total > maxAttachmentBytes) {
              exceeded = true;
              break;
            }
            chunks.push(chunk);
          }
          attachments.push({
            partId: part.partId,
            filename: part.filename,
            byteSize: total,
            oversized: exceeded,
            buffer: exceeded ? null : Buffer.concat(chunks),
          });
        }

        messages.push({
          uid: String(uid),
          uidValidity: currentUidValidity,
          messageId: msg.envelope?.messageId || null,
          senderEmail: senderAddr,
          subject,
          receivedAt: msg.envelope?.date ? new Date(msg.envelope.date) : new Date(),
          attachments,
        });
      }

      return {
        uidValidity: currentUidValidity,
        uidValidityChanged,
        highestUid: highestUid > 0 ? String(highestUid) : lastProcessedUid,
        scannedCount: filteredUids.length,
        messages,
      };
    });
  }
}
