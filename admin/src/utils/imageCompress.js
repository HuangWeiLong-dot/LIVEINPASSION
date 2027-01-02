// Create web delivery copies from the selected local image. The source file is unchanged.
// Masters: portrait 3200px / photography and editorial 4096px.
// JPEG/PNG previews keep the Worker-side hidden-photo blur decoder compatible.
export const mediaPolicy = (type) => ({
  masterEdge: type === 'me' ? 3200 : 4096,
  masterQuality: type === 'me' ? .90 : .92,
  previewEdge: type === 'blog' ? 1920 : 1280,
  previewQuality: .84,
});

async function decodeSource(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { image: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
    } catch { /* Fall through to HTML image decoding. */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image(); image.src = url; await image.decode();
    return { image, width: image.naturalWidth, height: image.naturalHeight, release: () => URL.revokeObjectURL(url) };
  } catch (err) { URL.revokeObjectURL(url); throw err; }
}

function makeCanvas(source, maxEdge) {
  const scale = Math.min(1, maxEdge / Math.max(source.width, source.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const context = canvas.getContext('2d', { alpha: true, willReadFrequently: true });
  if (!context) throw new Error('Image canvas is unavailable');
  context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
  context.drawImage(source.image, 0, 0, canvas.width, canvas.height);
  return { canvas, context };
}
function containsAlpha(context, width, height) {
  const bytes = context.getImageData(0, 0, width, height).data;
  for (let i = 3; i < bytes.length; i += 4) if (bytes[i] !== 255) return true;
  return false;
}
function encode(canvas, mime, quality) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (!blob || blob.type !== mime) reject(new Error(`Browser cannot encode ${mime}`));
    else resolve(blob);
  }, mime, quality));
}
export async function prepareMediaVariants(file, type) {
  if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) throw new Error('Choose a JPEG, PNG or WebP image');
  const source = await decodeSource(file); const policy = mediaPolicy(type);
  let master, preview;
  try {
    master = makeCanvas(source, policy.masterEdge);
    const high = await encode(master.canvas, 'image/webp', policy.masterQuality);
    const width = master.canvas.width, height = master.canvas.height;
    master.canvas.width = master.canvas.height = 0;
    preview = makeCanvas(source, policy.previewEdge);
    const hasAlpha = containsAlpha(preview.context, preview.canvas.width, preview.canvas.height);
    const mime = hasAlpha ? 'image/png' : 'image/jpeg';
    const low = await encode(preview.canvas, mime, policy.previewQuality);
    return { master: high, preview: low, width, height, sizeBytes: high.size };
  } finally {
    if (master) master.canvas.width = master.canvas.height = 0;
    if (preview) preview.canvas.width = preview.canvas.height = 0;
    source.release();
  }
}
