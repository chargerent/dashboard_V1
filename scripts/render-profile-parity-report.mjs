import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from '@playwright/test';
const out=path.resolve(process.argv[2]),native=JSON.parse(await readFile(path.join(out,'native.json'),'utf8'));
const ids=['en-ready','en-information','en-review','en-returned','fr-out_of_order','es-out_of_order'];
const rows=await Promise.all(ids.map(async id=>({...native.screens.find(s=>s.id===id),images:await Promise.all(['native','browser'].map(async type=>'data:image/png;base64,'+(await readFile(path.join(out,type,id+'.png'))).toString('base64')))})));
const browser=await chromium.launch({headless:true,channel:'chrome'});
try{
 const page=await browser.newPage();await page.setContent('<canvas></canvas>');
 const png=await page.evaluate(async rows=>{
  const column=520,scale=column/1016,heights=rows.map(r=>Math.ceil(r.height*scale)+40),canvas=document.querySelector('canvas');canvas.width=1100;canvas.height=50+heights.reduce((a,b)=>a+b);
  const c=canvas.getContext('2d');c.fillStyle='#fff';c.fillRect(0,0,canvas.width,canvas.height);c.fillStyle='#123c31';c.font='bold 20px Arial';c.fillText('Android app 157',20,30);c.fillText('Dashboard preview',560,30);
  let y=50;for(let i=0;i<rows.length;i++){
   const row=rows[i];c.fillStyle='#334155';c.font='16px Arial';c.fillText(row.id,20,y+18);
   const images=await Promise.all(row.images.map(src=>new Promise(resolve=>{const image=new Image();image.onload=()=>resolve(image);image.src=src;})));
   for(let j=0;j<2;j++)c.drawImage(images[j],row.x,row.y,row.width,row.height,20+j*540,y+26,column,row.height*scale);
   y+=heights[i];
  }return canvas.toDataURL('image/png').split(',')[1];
 },rows);
 await writeFile(path.join(out,'comparison.png'),Buffer.from(png,'base64'));
}finally{await browser.close();}
console.log('Saved native/dashboard comparison.');
