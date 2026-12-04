/** Convert supported YouTube URLs into privacy-enhanced in-app embeds. */
export function youtubeEmbedUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const host = url.hostname.toLowerCase().replace(/^(www|m)\./, '');
    const parts = url.pathname.split('/').filter(Boolean);
    let id = '';

    if (host === 'youtu.be' && parts.length === 1) id = parts[0];
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (url.pathname === '/watch') id = url.searchParams.get('v') ?? '';
      if (parts.length === 2 && ['embed', 'shorts', 'live'].includes(parts[0])) id = parts[1];
    }
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;

    const start = Math.max(0, Number.parseInt(url.searchParams.get('t') ?? '0', 10) || 0);
    const embed = new URL(`https://www.youtube-nocookie.com/embed/${id}`);
    if (start) embed.searchParams.set('start', String(start));
    embed.searchParams.set('rel', '0');
    return embed.toString();
  } catch {
    return null;
  }
}

/** Never expose a stored URL as the visible lecture heading. */
export function lectureHeading(title: string | null | undefined, position = 0): string {
  const candidate = title?.trim() ?? '';
  if (candidate && !/^https?:\/\//i.test(candidate)) return candidate;
  return `Lecture video${position > 0 ? ` ${position + 1}` : ''}`;
}
