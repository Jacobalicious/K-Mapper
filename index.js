import express from 'express';
import fs from 'fs/promises';
import path from 'path';
import axios from 'axios';
import { fileURLToPath } from 'url';
import { loginKakao } from './cookieGrabber.js';
import { updateKakaoMap } from './updateKM.js';

const app = express();
const port = process.env.PORT || 3000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

app.use(express.json({ limit: '50mb' })); // or even '10mb' if needed

// =========================
// Check KM Login Status
// =========================
app.post('/api/checkKMLogin', async (req, res) => {
  const { spreadsheetName, sheetName, user } = req.body;

  if (!spreadsheetName || !sheetName || !user) {
    return res.status(400).json({ status: 'error', message: 'Missing required fields' });
  }

  const userDir = path.join(__dirname, 'storage', sheetName, user);
  const credPath = path.join(userDir, 'credentials.json');
  const cookiePath = path.join(userDir, 'cookies.json');

  try {
    const credsExist = await fs.access(credPath).then(() => true).catch(() => false);
    if (!credsExist) {
      return res.json({ status: 'missing_credentials' });
    }

    const cookiesExist = await fs.access(cookiePath).then(() => true).catch(() => false);
    const { username, password } = JSON.parse(await fs.readFile(credPath, 'utf8'));

    let cookiesAreValid = false;

    if (cookiesExist) {
      try {
        // ✅ This is where you validate the cookies (dry run)
        await updateKakaoMap(cookiePath, [], true);
        cookiesAreValid = true;
      } catch (err) {
        const msg = err.message || '';
        console.warn('⚠️ Cookie validation failed:', msg);
      }
    }

    if (!cookiesAreValid) {
      console.log('🔄 Attempting re-login with credentials...');
      const loginResult = await loginKakao(username, password, cookiePath);

      if (!loginResult.success) {
        return res.status(500).json({ status: 'cookie_grab_failed', message: loginResult.error });
      }

      try {
        // Validate newly grabbed cookies
        await updateKakaoMap(cookiePath, [], true);
        cookiesAreValid = true;
      } catch (err) {
        return res.status(500).json({ status: 'update_failed', message: 'Validation failed after re-login' });
      }
    }

    if (cookiesAreValid) {
      return res.json({ status: 'ready_for_data' });
    } else {
      return res.status(500).json({ status: 'unverified', message: 'Unable to verify cookie/session' });
    }

  } catch (err) {
    console.error('❌ Error during checkKMLogin:', err);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});



// =========================
// Login and Send Data to KakaoMap
// =========================
app.post('/api/login', async (req, res) => {
  const { username, password, user, spreadsheetName, sheet } = req.body;

  if (!username || !password || !user || !sheet || !spreadsheetName) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const userDir = path.join(__dirname, 'storage', sheet, user);
  const credPath = path.join(userDir, 'credentials.json');
  const cookiePath = path.join(userDir, 'cookies.json');

  try {
    await fs.mkdir(userDir, { recursive: true });

    const loginResult = await loginKakao(username, password, cookiePath);
    if (!loginResult.success) {
      const msg = loginResult.error?.includes('Navigation timeout') ?
        'Incorrect username or password' :
        loginResult.error;
      return res.status(500).json({ error: 'Login failed: ' + msg });
    }

    // Save credentials
    await fs.writeFile(credPath, JSON.stringify({ username, password }, null, 2));

    // Validate new cookies
    try {
      await updateKakaoMap(cookiePath, [], true); // dry run
      return res.json({ status: 'ready_for_data' }); // 🟢 signal front end to send data
    } catch (err) {
      console.error('❌ Cookie validation failed:', err.message);
      return res.status(500).json({ error: 'Cookie validation failed: ' + err.message });
    }

  } catch (err) {
    console.error('❌ Error in /api/login:', err);
    return res.status(500).json({ error: err.message });
  }
});

import JSZip from 'jszip'; // ⬅️ Add this to the top if not already

app.post('/api/upload', async (req, res) => {
  try {
    const { compressed } = req.body;
    if (!compressed) {
      return res.status(400).json({ error: 'Missing compressed payload' });
    }

    const zipBuffer = Buffer.from(compressed, 'base64');
    const zip = await JSZip.loadAsync(zipBuffer);
    const jsonData = await zip.file('data.json')?.async('string');

    if (!jsonData) {
      return res.status(400).json({ error: 'Missing data.json in ZIP' });
    }

    const data = JSON.parse(jsonData);
    const { user, spreadsheetName, sheet, households } = data;

    if (!user || !spreadsheetName || !sheet || !Array.isArray(households)) {
      return res.status(400).json({ error: 'Missing or invalid fields inside compressed JSON' });
    }

    const cookiePath = path.join(__dirname, 'storage', sheet, user, 'cookies.json');
    await updateKakaoMap(cookiePath, households);

    return res.json({ message: '✅ KakaoMap updated with household data' });

  } catch (err) {
    console.error('❌ Error during /api/upload:', err);
    return res.status(500).json({ error: err.message });
  }
});


// =========================
// Health Check Route
// =========================
app.get('/', (req, res) => {
  res.send('🚀 Kakao Login API is alive!');
});

// =========================
// Start the server
// =========================
app.listen(port, () => {
  console.log(`🚀 Server running on port ${port}`);
});

