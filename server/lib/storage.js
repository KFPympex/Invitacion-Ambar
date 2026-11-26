import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Almacenamiento de fotografías.
 *  - local:      disco del servidor (requiere volumen persistente en producción).
 *  - cloudinary: almacenamiento en la nube vía API REST firmada (sin SDK).
 * Los nombres son aleatorios de 128 bits, por lo que las URL no son adivinables.
 */
export function createStorage(cfg) {
  return cfg.storageDriver === 'cloudinary' ? cloudinaryDriver(cfg.cloudinary) : localDriver(cfg.uploadDir);
}

const SAFE_FILE = /^[a-f0-9]{32}(_t)?\.(jpg|png|webp)$/;

function localDriver(uploadDir) {
  const dir = path.join(uploadDir, 'photos');
  fs.mkdirSync(dir, { recursive: true });
  return {
    name: 'local',
    async save(buf, id, type) {
      const file = `${id}.${type.ext}`;
      if (!SAFE_FILE.test(file)) throw new Error('Nombre de archivo inválido');
      await fsp.writeFile(path.join(dir, file), buf, { flag: 'wx' });
      return { url: `/media/photos/${file}`, ref: { driver: 'local', file } };
    },
    async remove(ref) {
      if (ref?.driver !== 'local' || !SAFE_FILE.test(ref.file || '')) return;
      await fsp.rm(path.join(dir, ref.file), { force: true });
    },
  };
}

function cloudinaryDriver({ cloudName, apiKey, apiSecret, folder }) {
  const base = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image`;
  const sign = (params) => {
    const str = Object.keys(params)
      .sort()
      .map((k) => `${k}=${params[k]}`)
      .join('&');
    return crypto.createHash('sha1').update(str + apiSecret).digest('hex');
  };

  return {
    name: 'cloudinary',
    async save(buf, id, type) {
      const params = { folder, public_id: id, timestamp: Math.floor(Date.now() / 1000), overwrite: 'false' };
      const form = new FormData();
      form.append('file', new Blob([buf], { type: type.mime }), `${id}.${type.ext}`);
      for (const [k, v] of Object.entries(params)) form.append(k, String(v));
      form.append('api_key', apiKey);
      form.append('signature', sign(params));
      const res = await fetch(`${base}/upload`, { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.secure_url) {
        throw new Error(`Cloudinary: ${data?.error?.message || res.status}`);
      }
      return { url: data.secure_url, ref: { driver: 'cloudinary', public_id: data.public_id } };
    },
    async remove(ref) {
      if (ref?.driver !== 'cloudinary' || !ref.public_id) return;
      const params = { public_id: ref.public_id, timestamp: Math.floor(Date.now() / 1000), invalidate: 'true' };
      const form = new FormData();
      for (const [k, v] of Object.entries(params)) form.append(k, String(v));
      form.append('api_key', apiKey);
      form.append('signature', sign(params));
      const res = await fetch(`${base}/destroy`, { method: 'POST', body: form });
      if (!res.ok) throw new Error(`Cloudinary destroy: ${res.status}`);
    },
  };
}
