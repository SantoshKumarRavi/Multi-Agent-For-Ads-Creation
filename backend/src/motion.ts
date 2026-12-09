import { createHash } from 'node:crypto';

export interface MotionSubject {
  title: string;
  aspect: number;
  ordinal: number;
}

const paths = {
  push: { zoom: [1.02, 1.15], x: [0.5, 0.5], y: [0.5, 0.5] },
  pull: { zoom: [1.15, 1.02], x: [0.5, 0.5], y: [0.5, 0.5] },
  slideRight: { zoom: [1.13, 1.13], x: [0.16, 0.84], y: [0.5, 0.5] },
  slideLeft: { zoom: [1.13, 1.13], x: [0.84, 0.16], y: [0.5, 0.5] },
  rise: { zoom: [1.13, 1.13], x: [0.5, 0.5], y: [0.82, 0.18] },
  descend: { zoom: [1.13, 1.13], x: [0.5, 0.5], y: [0.18, 0.82] },
} as const;

type PhotoMove = keyof typeof paths;

function productProfile({ title, aspect }: MotionSubject) {
  if (/\b(shirt|dress|hoodie|bottle|jacket|tumbler|pants|vest)\b/i.test(title) || aspect < 0.78) return 'tall';
  if (/\b(shoes?|sneakers?|sunglasses|glasses|keyboard)\b/i.test(title) || aspect > 1.28) return 'wide';
  return 'compact';
}

const photoMoves: Record<ReturnType<typeof productProfile>, readonly PhotoMove[]> = {
  tall: ['rise', 'push', 'descend', 'pull'],
  wide: ['slideRight', 'push', 'slideLeft', 'pull'],
  compact: ['push', 'slideRight', 'pull', 'rise'],
};

const heroDirections = {
  tall: [
    'Use a slow, shallow camera rise to lead the eye from the lower silhouette toward the top. Let a broad studio highlight move across the existing surface.',
    'Begin with slightly more space around the product, then ease forward at eye level to reveal its existing surface details. Keep the original orientation.',
    'Lead with the top of the silhouette and ease the camera down. Let the background shift subtly in depth while the product holds still.',
  ],
  wide: [
    'Glide sideways along the product at a nearly constant distance. Create depth with subtle background parallax and keep both ends in frame.',
    'Ease back from a well-framed product view into a wider studio composition. Let a gentle moving highlight trace the existing edges.',
    'Start slightly off center and slide toward a balanced centered view. Keep the product fixed and change the angle only a few degrees.',
  ],
  compact: [
    'Ease the camera forward slightly to draw attention to the existing texture, with a soft change in studio lighting as the camera settles.',
    'Reveal the shape with a short diagonal camera glide and subtle background parallax. Keep the product facing the original direction.',
    'Pull back a little as a broad soft highlight sweeps across the existing texture, then settle into a balanced product view.',
  ],
};

function productSeed(title: string) {
  return createHash('sha256').update(title.trim().toLowerCase()).digest().readUInt16BE();
}

export function heroMotion(subject: MotionSubject, attempt: number) {
  const options = heroDirections[productProfile(subject)];
  return options[(productSeed(subject.title) + subject.ordinal - 1 + attempt) % options.length];
}

export function photoMotion(subject: MotionSubject, width: number, height: number, duration: number) {
  const options = photoMoves[productProfile(subject)];
  const move = options[(productSeed(subject.title) + subject.ordinal - 1) % options.length];
  const { zoom, x, y } = paths[move];
  const frames = Math.max(1, Math.round(duration * 25));
  const progress = '(1-cos(PI*on/' + Math.max(1, frames - 1) + '))/2';
  const interpolate = ([start, end]: readonly [number, number]) =>
    '(' + start + '+(' + (end - start) + ')*' + progress + ')';
  // Oversample the canvas so small animated shifts look smooth. Reserve space for the full photo at either extreme.
  const inset = (size: number) => 2 * Math.floor(size * 0.76);
  const filter = [
    'scale=' + inset(width) + ':' + inset(height) + ':force_original_aspect_ratio=decrease',
    'pad=' + width * 2 + ':' + height * 2 + ':(ow-iw)/2:(oh-ih)/2:color=0xf0f1eb',
    'setsar=1',
    'zoompan=z=\'' + interpolate(zoom) + '\':x=\'(iw-iw/zoom)*' + interpolate(x) +
      '\':y=\'(ih-ih/zoom)*' + interpolate(y) + '\':d=' + frames + ':s=' + width + 'x' + height + ':fps=25',
    'format=yuv420p',
  ].join(',');
  return { move, filter, frames };
}
