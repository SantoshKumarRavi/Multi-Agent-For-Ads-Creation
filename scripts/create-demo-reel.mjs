import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile, copyFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

const root = path.resolve(import.meta.dirname, '..');
const publicDir = path.join(root, 'frontend', 'public');
const scratch = await mkdtemp(path.join(os.tmpdir(), 'catalog-to-reels-demo-'));
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const posterPath = path.join(publicDir, 'sample-reel-poster.png');
const reelPath = path.join(publicDir, 'sample-reel.mp4');

function templateSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280" viewBox="0 0 720 1280">
    <defs>
      <linearGradient id="paper" x2=".9" y2="1"><stop stop-color="#f7f0e4"/><stop offset="1" stop-color="#e6eee3"/></linearGradient>
      <linearGradient id="glass" x2="1" y2="1"><stop stop-color="#ecdbb9"/><stop offset=".48" stop-color="#c8b18b"/><stop offset="1" stop-color="#a38c68"/></linearGradient>
      <linearGradient id="label" x2="0" y2="1"><stop stop-color="#334c3d"/><stop offset="1" stop-color="#20372b"/></linearGradient>
      <radialGradient id="glow"><stop stop-color="#fff6d7" stop-opacity=".92"/><stop offset="1" stop-color="#fff6d7" stop-opacity="0"/></radialGradient>
      <filter id="shadow" x="-30%" y="-30%" width="160%" height="180%"><feGaussianBlur stdDeviation="20"/></filter>
    </defs>
    <rect width="720" height="1280" fill="url(#paper)"/>
    <circle cx="555" cy="390" r="290" fill="url(#glow)"/>
    <circle cx="70" cy="700" r="100" fill="#d9e5d6" opacity=".44"/>
    <circle cx="658" cy="1030" r="126" fill="#eadcc7" opacity=".42"/>
    <text x="50" y="76" fill="#334c3d" font-family="Arial,sans-serif" font-size="22" font-weight="700" letter-spacing="3">EVERGREEN SKIN</text>
    <text x="50" y="106" fill="#84927e" font-family="Arial,sans-serif" font-size="12" font-weight="700" letter-spacing="2">ONE CATALOG · ONE TEMPLATE</text>
    <rect x="570" y="48" width="92" height="46" rx="23" fill="#334c3d"/><text x="616" y="77" text-anchor="middle" fill="#f7f0e4" font-family="Arial,sans-serif" font-size="14" font-weight="700">SKU 01</text>
    <ellipse cx="360" cy="770" rx="190" ry="38" fill="#5c6c58" opacity=".18" filter="url(#shadow)"/>
    <ellipse cx="360" cy="758" rx="176" ry="25" fill="#68715c" opacity=".16"/>
    <rect x="300" y="178" width="120" height="126" rx="18" fill="#354d3e"/>
    <rect x="284" y="265" width="152" height="44" rx="12" fill="#253c30"/>
    <rect x="245" y="292" width="230" height="455" rx="48" fill="url(#glass)" stroke="#9b8669" stroke-width="3"/>
    <path d="M286 330 Q274 515 290 680" fill="none" stroke="#fff7e6" stroke-width="12" opacity=".48" stroke-linecap="round"/>
    <rect x="274" y="520" width="172" height="142" rx="14" fill="url(#label)"/>
    <text x="360" y="559" text-anchor="middle" fill="#d9e2c5" font-family="Arial,sans-serif" font-size="12" font-weight="700" letter-spacing="2">EVERGREEN</text>
    <text x="360" y="598" text-anchor="middle" fill="#f9f3e8" font-family="Arial,sans-serif" font-size="24" font-weight="700">DAILY DEW</text>
    <text x="360" y="628" text-anchor="middle" fill="#dfddc9" font-family="Arial,sans-serif" font-size="11" letter-spacing="1">MOISTURIZER · 50 ML</text>
    <rect x="42" y="830" width="636" height="356" rx="24" fill="#fffdf8" stroke="#d9e2d5" stroke-width="2"/>
    <rect x="66" y="854" width="148" height="34" rx="17" fill="#e9efe5"/><text x="140" y="876" text-anchor="middle" fill="#456244" font-family="Arial,sans-serif" font-size="12" font-weight="700" letter-spacing="1">PRODUCT VIDEO</text>
    <text x="68" y="948" fill="#263a2e" font-family="Arial,sans-serif" font-size="38" font-weight="700">Daily Dew</text>
    <text x="68" y="994" fill="#263a2e" font-family="Arial,sans-serif" font-size="38" font-weight="700">Moisturizer</text>
    <text x="68" y="1050" fill="#334c3d" font-family="Arial,sans-serif" font-size="28" font-weight="700">USD 24.00</text>
    <rect x="304" y="1023" width="112" height="38" rx="19" fill="#334c3d"/><text x="360" y="1048" text-anchor="middle" fill="#fff" font-family="Arial,sans-serif" font-size="15" font-weight="700">25% OFF</text>
    <text x="68" y="1124" fill="#718170" font-family="Arial,sans-serif" font-size="18">Free shipping over $50</text>
    <text x="68" y="1232" fill="#84927e" font-family="Arial,sans-serif" font-size="12" letter-spacing="1">SYNTHETIC CATALOG · SILENT LOCAL MOTION · NO AI</text>
  </svg>`;
}

try {
  await mkdir(publicDir, { recursive: true });
  const frame = path.join(scratch, 'template.png');
  await sharp(Buffer.from(templateSvg())).png().toFile(frame);
  await copyFile(frame, posterPath);
  execFileSync(ffmpeg, ['-y','-loop','1','-framerate','30','-i',frame,
    '-vf',"scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:color=0xf0f1eb,zoompan=z='min(zoom+0.00012,1.025)':d=360:s=720x1280:fps=30,format=yuv420p",
    '-t','12','-an','-c:v','libx264','-preset','veryfast','-crf','19','-pix_fmt','yuv420p','-movflags','+faststart',reelPath],{stdio:'inherit'});
  const probe=execFileSync(process.env.FFPROBE_PATH||'ffprobe',['-v','error','-show_entries','format=duration','-show_entries','stream=width,height,codec_name,r_frame_rate','-of','json',reelPath],{encoding:'utf8'});
  const info=JSON.parse(probe);
  if(!info.streams?.some(stream=>stream.codec_name==='h264'&&stream.width===720&&stream.height===1280&&stream.r_frame_rate==='30/1')||Math.abs(Number(info.format.duration)-12)>0.12)throw new Error('Sample reel did not pass the 720x1280 H.264 30-fps 12-second media check.');
  console.log(`Created ${path.relative(root,reelPath)} (${Number(info.format.duration).toFixed(2)} s, silent single-template sample).`);
} finally {
  await rm(scratch,{recursive:true,force:true});
}
