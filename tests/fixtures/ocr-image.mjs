import {chromium} from 'playwright';
export async function ocrFixture(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{const page=await browser.newPage();const image=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=720;c.height=230;const x=c.getContext('2d');x.fillStyle='white';x.fillRect(0,0,720,230);x.fillStyle='black';x.font='bold 64px sans-serif';x.fillText('TEST 1234',24,85);x.font='56px sans-serif';x.fillText('金币 98',24,180);return c.toDataURL('image/png');});return Buffer.from(image.split(',')[1],'base64');}finally{await browser.close();}
}
