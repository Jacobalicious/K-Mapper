import puppeteer from 'puppeteer';
import axios from 'axios';
import fs from 'fs/promises';

const TARGET_FOLDER_NAME = "MEMBERS❤️";

async function loadCookies(cookiePath) {
  const raw = await fs.readFile(cookiePath, 'utf8');
  const cookies = JSON.parse(raw);
  return {
    rawList: cookies,
    cookieHeader: cookies.map(c => `${c.name}=${c.value}`).join('; ')
  };
}

async function getFolderByName(nameLike, cookieHeader) {
  const headers = {
    'User-Agent': 'Mozilla/5.0',
    'Accept': 'application/json, text/javascript, */*; q=0.01',
    'X-Requested-With': 'XMLHttpRequest',
    'Referer': 'https://map.kakao.com/',
    'Cookie': cookieHeader,
  };

  const res = await axios.get('https://map.kakao.com/folder/list.json?sort=CREATE_AT', { headers });

  if (res.data.status?.code !== 'SUCCESS') {
    throw new Error('Failed to fetch folder list: ' + JSON.stringify(res.data));
  }

  return res.data.result.find(f => f.title.toLowerCase() === nameLike.toLowerCase()) || null;
}


async function deleteFolder(folderId, cookieHeader) {
  const headers = {
    'User-Agent': 'Mozilla/5.0',
    'Accept': 'application/json, text/javascript, */*; q=0.01',
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    'Referer': 'https://map.kakao.com/',
    'Origin': 'https://map.kakao.com',
    'Cookie': cookieHeader,
  };

  const res = await axios.post('https://map.kakao.com/folder/delete.json', { folderIds: [folderId] }, { headers });

  if (res.status === 200) {
    console.log(`✅ Deleted folder ID: ${folderId}`);
  } else {
    throw new Error(`Failed to delete folder ID: ${folderId}, status: ${res.status}`);
  }
}

async function createFolder(title, memo, cookieHeader) {
  const headers = {
    'User-Agent': 'Mozilla/5.0',
    'Accept': 'application/json, text/javascript, */*; q=0.01',
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    'Referer': 'https://map.kakao.com/',
    'Origin': 'https://map.kakao.com',
    'Cookie': cookieHeader,
  };

  const payload = {
    title,
    memo,
    icon: "02",
    status: "P",
  };

  const res = await axios.post('https://map.kakao.com/folder/add.json', payload, { headers });

  console.log('🛠 Create folder response:', res.data);

  if (res.data.status?.code === 'SUCCESS') {
    return res.data.req.folderId || null;
  } else {
    return null;
  }
}

export async function updateKakaoMap(cookiePath, households, validateOnly = false) {
  try {
    console.log('📦 Loading cookies...');
    const { rawList: cookies, cookieHeader } = await loadCookies(cookiePath);

    console.log('🔍 Checking folder existence...');
    const folderCheck = await getFolderByName(TARGET_FOLDER_NAME, cookieHeader);
    console.log('✅ Cookie check passed');

    if (validateOnly) return;

    if (folderCheck) {
      console.log(`⚠️ Folder exists (ID: ${folderCheck.folderId}), deleting...`);
      await deleteFolder(folderCheck.folderId, cookieHeader);
    }

    console.log('📁 Creating folder...');
    const newFolderId = await createFolder(
      TARGET_FOLDER_NAME,
      "노란색: 비활동 녹색: 회원 분홍색: 방문됨 빨간색: 나쁜",
      cookieHeader
    );

    if (!newFolderId) {
      throw new Error('❌ Could not create folder.');
    }

    console.log('🚀 Launching browser...');
    const browser = await puppeteer.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
    });

    const page = await browser.newPage();
    page.on('console', msg => console.log('📋 PAGE LOG:', msg.text()));

    await page.setCookie(...cookies);
    await page.goto('https://map.kakao.com', { waitUntil: 'networkidle2' });

    console.log('🕒 Waiting for map to settle...');
    await new Promise(resolve => setTimeout(resolve, 5000));

    const chunkSize = 50;
    for (let i = 0; i < households.length; i += chunkSize) {
      const chunk = households.slice(i, i + chunkSize);
      console.log(`📦 Sending chunk ${i / chunkSize + 1} (${chunk.length} items)`);

      await page.evaluate(async (folderId, chunk) => {
        console.log('📦 Evaluating upload inside page...');
        try {
          const markerData = chunk.map(h => {
            const latLng = new kakao.maps.LatLng(h.coordinates.latitude, h.coordinates.longitude);
            const coords = latLng.toCoords();
            return {
              type: "point",
              display1: h.name,
              x: Math.round(coords.getX()),
              y: Math.round(coords.getY()),
              color: h.active,
              folderId: folderId.toString(),
              memo: h.memo,
            };
          });

          const res = await fetch("https://map.kakao.com/favorite/add.json", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(markerData),
          });

          const data = await res.json();
          console.log("✅ Upload status:", data.status);
        } catch (err) {
          console.error("❌ Error inside evaluate:", err.message || err);
        }
      }, newFolderId, chunk);

      await new Promise(r => setTimeout(r, 1000)); // short pause between chunks
    }

    await browser.close();
    console.log('✅ All data uploaded successfully.');
  } catch (err) {
    console.error('❌ updateKakaoMap failed:', err.stack || err);
    throw err;
  }
}
