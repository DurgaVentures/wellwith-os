import {createHash} from 'node:crypto';
export function messageContent(message: Record<string, any>): Record<string, unknown> {
  const type = String(message.type ?? 'unknown');
  if (type === 'unsupported' || type === 'unknown') {
    const providerCodes = Array.isArray(message.errors) ? message.errors.slice(0, 5)
      .map((item: any) => item?.code).filter((code: unknown): code is number => typeof code === 'number' && Number.isSafeInteger(code) && code > 0) : [];
    return { type, unavailable: true, ...(providerCodes.length ? { providerCodes: [...new Set(providerCodes)] } : {}) };
  }
  if (type === 'reaction') {
    const emoji = typeof message.reaction?.emoji === 'string' ? message.reaction.emoji.slice(0, 64) : '';
    const target = typeof message.reaction?.message_id === 'string' ? message.reaction.message_id.slice(0, 512) : '';
    return { type, ...(emoji ? { emoji } : {}), ...(target ? { reactionMessageId: target } : {}) };
  }
  if (type === 'text') return { type, text: String(message.text?.body ?? '').slice(0, 4096) };
  if (type === 'button') return { type, text: String(message.button?.text ?? '').slice(0, 1024), payload: String(message.button?.payload ?? '').slice(0, 1024) };
  if (type === 'interactive') {
    // Never persist raw native form JSON, address, or token in the shared chat timeline.
    const native=message.interactive?.nfm_reply;if(message.interactive?.type==='nfm_reply'&&native?.name==='flow'){const raw=native?.response_json;return {type,text:'Form submitted',...(typeof raw==='string'&&raw.length<=4096?{flowResponseDigest:createHash('sha256').update(raw).digest('hex')}:{})};}
    const reply = message.interactive?.button_reply ?? message.interactive?.list_reply ?? {};
    return { type, text: String(reply.title ?? '').slice(0, 1024), replyId: String(reply.id ?? '').slice(0, 256) };
  }
  if (['image', 'audio', 'video', 'document', 'sticker'].includes(type)) {
    const media = message[type] ?? {};
    return {
      type,
      mediaId: String(media.id ?? '').slice(0, 256),
      mimeType: String(media.mime_type ?? '').slice(0, 128),
      caption: String(media.caption ?? '').slice(0, 1024),
      fileName: String(media.filename ?? '').slice(0, 255)
    };
  }
  if (type === 'location') {
    const location = message.location ?? {};
    return {
      type,
      latitude: Number(location.latitude),
      longitude: Number(location.longitude),
      name: String(location.name ?? '').slice(0, 255),
      address: String(location.address ?? '').slice(0, 512)
    };
  }
  return { type };
}

export function messagePreview(content: Record<string, unknown>): string {
  if (content.unavailable === true) return 'Message unavailable';
  if (content.type === 'reaction') return typeof content.emoji === 'string' && content.emoji ? 'Reaction: ' + content.emoji : 'Reaction update';
  const text = typeof content.text === 'string' ? content.text : '';
  const caption = typeof content.caption === 'string' ? content.caption : '';
  return (text || caption || `${String(content.type ?? 'unknown')} message`).slice(0, 180);
}

