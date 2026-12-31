// ADMIN: step one of adding a photo. The dashboard shows a progress bar while this runs,
// then the photo is attached to an event or gallery entry when the manager presses Save.
//   POST   { imageData, folder: 'gallery' | 'events' | 'products' }  -> { url }
//   DELETE ?url=...   discard an upload that was never saved (refuses if anything still uses it)
import { route, HttpError, need } from '../_lib/http.js';
import { readJSON, saveImage, removeImage, isOwnedImage } from '../_lib/store.js';
import { EVENTS_FILE } from '../_lib/events.js';
import { select } from '../_lib/db.js';

const FOLDERS = ['gallery', 'events', 'products'];
const permFor = folder => (folder === 'products' ? 'products' : 'events');

export default route({
  async POST(req) {
    const { imageData, folder } = req.body || {};
    if (!FOLDERS.includes(folder)) throw new HttpError(400, 'Unknown upload type.');
    need(req.user, permFor(folder));
    return { url: await saveImage(imageData, folder) };
  },

  async DELETE(req) {
    const url = req.query && req.query.url;
    const folder = FOLDERS.find(f => isOwnedImage(url, f));
    if (!folder) throw new HttpError(400, 'That is not one of this site’s photos.');
    need(req.user, permFor(folder));
    if (folder === 'products') {
      if ((await select('products', 'select=img')).some(p => p.img === url)) return { ok: true, kept: true };
      await removeImage(url);
      return { ok: true };
    }
    const [events, gallery] = await Promise.all([readJSON(EVENTS_FILE, []), readJSON('data/gallery.json', [])]);
    if (events.some(e => e.image === url) || gallery.some(p => p.url === url)) return { ok: true, kept: true };
    await removeImage(url);
    return { ok: true };
  },
}, { admin: true });
