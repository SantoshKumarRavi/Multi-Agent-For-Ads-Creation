import https from 'node:https';
import dns from 'node:dns/promises';
import net from 'node:net';

// Exclude private, loopback, link-local, multicast, and reserved IPs before making a URL request.
function publicAddress(address: string) {
  if (net.isIP(address) === 4) {
    const [a,b] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0)) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)));
  }
  // Public global-unicast IPv6 only. IPv4-mapped and local addresses are excluded.
  return /^[23]/.test(address);
}
// Product and generated-media downloader: require HTTPS/public DNS, pin the chosen address, and cap redirects/bytes/time.
export async function download(url: string, maxBytes = 25 * 1024 * 1024, redirects = 0, addressIndex = 0, timeoutMs = 60000): Promise<Buffer> {
  const target = new URL(url);
  if (target.protocol !== 'https:' || target.username || target.password || (target.port && target.port !== '443')) throw new Error('Media requires a public HTTPS URL');
  const addresses = await dns.lookup(target.hostname, { all: true });
  const publicAddresses = addresses.filter(a => publicAddress(a.address));
  if (!publicAddresses.length) throw new Error('Private media address is blocked');
  const candidates = publicAddresses.filter(a => a.family === 4);
  const pinned = candidates.length ? candidates[addressIndex % candidates.length] : publicAddresses[0];
  return new Promise((resolve, reject) => {
    const req = https.get(target, {
      lookup: (_hostname: string, options: any, callback: any) => options.all
        ? callback(null, [pinned])
        : callback(null, pinned.address, pinned.family),
      headers: { 'User-Agent': 'Grapes-Catalog-Reels/1.0' },
    } as any, response => {
      const status = response.statusCode ?? 500;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume();
        if (redirects >= 4) { reject(new Error('Too many media redirects')); return; }
        download(new URL(response.headers.location, target).href, maxBytes, redirects + 1, addressIndex, timeoutMs).then(resolve, reject);
        return;
      }
      if (status !== 200) { response.resume(); reject(new Error('Media download failed with HTTP ' + status)); return; }
      const chunks: Buffer[] = []; let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > maxBytes) { req.destroy(new Error('Media exceeds size limit')); return; }
        chunks.push(chunk);
      });
      response.on('end', () => resolve(Buffer.concat(chunks)));
      response.on('error', reject);
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('Media download timed out')));
    req.on('error', reject);
  });
}
