import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

export const MEDIA_BUCKET = 'miray-media';
export const DATA_BUCKET = 'miray-data';
export const REMOTE_STORE_PATH = 'store.json';

let cachedClient = null;
let cachedConfigKey = '';
let bucketsInitialized = false;

export function normalizeSupabaseUrl(rawUrl) {
  if (!rawUrl) return '';
  return String(rawUrl)
    .trim()
    .replace(/\/rest\/v1\/?$/i, '')
    .replace(/\/+$/, '');
}

export function getSupabaseCredentials(dataDir) {
  let url = process.env.SUPABASE_URL || '';
  let key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    '';

  if ((!url || !key) && dataDir) {
    const localCfgPath = path.join(dataDir, 'supabase.local.json');
    if (fs.existsSync(localCfgPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(localCfgPath, 'utf8'));
        url = url || parsed.url || '';
        key = key || parsed.key || '';
      } catch {
        // ignore invalid local config
      }
    }
  }

  return {
    url: normalizeSupabaseUrl(url),
    key: String(key || '').trim(),
  };
}

export function getSupabaseClient(dataDir) {
  const { url, key } = getSupabaseCredentials(dataDir);
  if (!url || !key) return null;

  const configKey = `${url}::${key.slice(0, 16)}`;
  if (cachedClient && cachedConfigKey === configKey) {
    return cachedClient;
  }

  cachedClient = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  cachedConfigKey = configKey;
  bucketsInitialized = false;
  return cachedClient;
}

export async function ensureSupabaseBuckets(dataDir) {
  const supabase = getSupabaseClient(dataDir);
  if (!supabase) return false;
  if (bucketsInitialized) return true;

  const { data: buckets, error: listErr } = await supabase.storage.listBuckets();
  if (listErr) {
    throw new Error(`Supabase listBuckets failed: ${listErr.message}`);
  }

  const existingNames = new Set((buckets || []).map((b) => b.name));

  if (!existingNames.has(MEDIA_BUCKET)) {
    const { error } = await supabase.storage.createBucket(MEDIA_BUCKET, {
      public: true,
      fileSizeLimit: 52428800, // 50MB (Supabase Free tier max)
    });
    if (error && !/already exists/i.test(error.message)) {
      throw new Error(`Failed to create ${MEDIA_BUCKET} bucket: ${error.message}`);
    }
  }

  if (!existingNames.has(DATA_BUCKET)) {
    const { error } = await supabase.storage.createBucket(DATA_BUCKET, {
      public: false,
      fileSizeLimit: 10485760, // 10MB for JSON DB
    });
    if (error && !/already exists/i.test(error.message)) {
      throw new Error(`Failed to create ${DATA_BUCKET} bucket: ${error.message}`);
    }
  }

  bucketsInitialized = true;
  return true;
}

export async function loadRemoteStoreJson(dataDir) {
  const supabase = getSupabaseClient(dataDir);
  if (!supabase) return null;
  await ensureSupabaseBuckets(dataDir);

  const { data, error } = await supabase.storage
    .from(DATA_BUCKET)
    .download(REMOTE_STORE_PATH);

  if (error) {
    if (/not found|404|object not found/i.test(error.message || '')) {
      return null;
    }
    // Check statusCode for missing file on fresh bucket
    if (error.statusCode === '404' || error.status === 404) {
      return null;
    }
    return null;
  }

  const text = await data.text();
  return JSON.parse(text);
}

export async function saveRemoteStoreJson(storeObj, dataDir) {
  const supabase = getSupabaseClient(dataDir);
  if (!supabase) return false;
  await ensureSupabaseBuckets(dataDir);

  const payload = Buffer.from(JSON.stringify(storeObj, null, 2), 'utf8');
  const { error } = await supabase.storage
    .from(DATA_BUCKET)
    .upload(REMOTE_STORE_PATH, payload, {
      contentType: 'application/json',
      upsert: true,
      cacheControl: '0',
    });

  if (error) {
    throw new Error(`Failed to save store.json to Supabase: ${error.message}`);
  }
  return true;
}

export function guessContentType(filename) {
  const ext = path.extname(filename || '').toLowerCase();
  const map = {
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.flac': 'audio/flac',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
  };
  return map[ext] || 'application/octet-stream';
}

export async function uploadBufferToSupabase(buffer, destPath, contentType, dataDir) {
  const supabase = getSupabaseClient(dataDir);
  if (!supabase) return null;
  await ensureSupabaseBuckets(dataDir);

  const { error } = await supabase.storage
    .from(MEDIA_BUCKET)
    .upload(destPath, buffer, {
      contentType: contentType || guessContentType(destPath),
      upsert: true,
      cacheControl: '3600',
    });

  if (error) {
    throw new Error(`Supabase media upload failed (${destPath}): ${error.message}`);
  }

  const { data } = supabase.storage.from(MEDIA_BUCKET).getPublicUrl(destPath);
  return data.publicUrl;
}

export async function uploadFileToSupabase(localFilePath, destPath, contentType, dataDir) {
  const buffer = fs.readFileSync(localFilePath);
  return uploadBufferToSupabase(
    buffer,
    destPath,
    contentType || guessContentType(localFilePath),
    dataDir
  );
}

export async function deleteMediaFromSupabase(publicUrl, dataDir) {
  const supabase = getSupabaseClient(dataDir);
  if (!supabase || !publicUrl) return;
  const marker = `/storage/v1/object/public/${MEDIA_BUCKET}/`;
  const idx = publicUrl.indexOf(marker);
  if (idx === -1) return;
  const objectPath = decodeURIComponent(publicUrl.slice(idx + marker.length));
  if (!objectPath) return;
  await supabase.storage.from(MEDIA_BUCKET).remove([objectPath]).catch(() => {});
}

export async function uploadPrivateBufferToSupabase(buffer, destPath, contentType, dataDir) {
  const supabase = getSupabaseClient(dataDir);
  if (!supabase) return false;
  await ensureSupabaseBuckets(dataDir);

  const cleanPath = String(destPath || '').replace(/^\/+/, '');
  if (!cleanPath || cleanPath.includes('..')) {
    throw new Error('Invalid private object path.');
  }

  const { error } = await supabase.storage
    .from(DATA_BUCKET)
    .upload(cleanPath, buffer, {
      contentType: contentType || guessContentType(cleanPath),
      upsert: true,
      cacheControl: '0',
    });

  if (error) {
    throw new Error(`Supabase private upload failed (${cleanPath}): ${error.message}`);
  }
  return true;
}

export async function downloadPrivateBufferFromSupabase(destPath, dataDir) {
  const supabase = getSupabaseClient(dataDir);
  if (!supabase) return null;
  await ensureSupabaseBuckets(dataDir);

  const cleanPath = String(destPath || '').replace(/^\/+/, '');
  if (!cleanPath || cleanPath.includes('..')) return null;

  const { data, error } = await supabase.storage.from(DATA_BUCKET).download(cleanPath);
  if (error || !data) return null;
  const arrBuf = await data.arrayBuffer();
  return Buffer.from(arrBuf);
}

export async function inspectPrivateObjectInSupabase(destPath, dataDir) {
  const supabase = getSupabaseClient(dataDir);
  if (!supabase) {
    return { ok: false, status: 'missing_object', error: 'Supabase not configured' };
  }
  const cleanPath = String(destPath || '').replace(/^\/+/, '').replace(/\\/g, '/');
  if (!cleanPath || cleanPath.includes('..')) {
    return { ok: false, status: 'access_denied', error: 'Invalid private storage path' };
  }
  try {
    await ensureSupabaseBuckets(dataDir);
    const slashIdx = cleanPath.lastIndexOf('/');
    const dir = slashIdx >= 0 ? cleanPath.slice(0, slashIdx) : '';
    const name = slashIdx >= 0 ? cleanPath.slice(slashIdx + 1) : cleanPath;
    const { data, error } = await supabase.storage.from(DATA_BUCKET).list(dir, {
      search: name,
      limit: 100,
    });
    if (error) {
      const msg = String(error.message || '');
      const statusCode = Number(error.status || error.statusCode || 0);
      if (statusCode === 404 || /not found|404/i.test(msg)) {
        return { ok: false, status: 'missing_object', error: msg };
      }
      if (statusCode === 401 || statusCode === 403 || /forbidden|unauthorized|permission|policy|row-level/i.test(msg)) {
        return { ok: false, status: 'access_denied', error: msg || 'Storage access denied' };
      }
      return { ok: false, status: 'temporary_error', error: msg || 'Storage temporary check error' };
    }
    const exact = (data || []).find((entry) => entry && entry.name === name);
    if (!exact) {
      return { ok: false, status: 'missing_object', error: 'Object not found in private storage' };
    }
    const size = Number(exact.metadata?.size ?? 1);
    if (Number.isFinite(size) && size <= 0) {
      return { ok: false, status: 'missing_object', error: 'Empty private object' };
    }
    return { ok: true, status: 'ready', size };
  } catch (err) {
    return {
      ok: false,
      status: 'temporary_error',
      error: err instanceof Error ? err.message : 'Storage connectivity error',
    };
  }
}

export async function deletePrivateFromSupabase(destPath, dataDir) {
  const supabase = getSupabaseClient(dataDir);
  if (!supabase || !destPath) return;
  const cleanPath = String(destPath).replace(/^\/+/, '');
  if (!cleanPath || cleanPath.includes('..')) return;
  await supabase.storage.from(DATA_BUCKET).remove([cleanPath]).catch(() => {});
}
