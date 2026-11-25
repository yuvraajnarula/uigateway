import { fetch } from 'undici';

async function test() {
  const url = 'https://bundlephobia.com/api/size?package=@radix-ui/themes@latest';
  const response = await fetch(url, { headers: { accept: 'application/json' } });
  console.log('Status:', response.status);
  const text = await response.text();
  console.log(text.substring(0, 1000));
}

test().catch(console.error);