import assert from 'node:assert/strict';
import {readFile,readdir,stat} from 'node:fs/promises';
const directory=new URL('../assets/aftergrowth/',import.meta.url);
let models=0,bytes=0,images=0,clips=0;
for(const name of await readdir(directory)){
 const file=new URL(name,directory);bytes+=(await stat(file)).size;
 if(!name.endsWith('.glb'))continue;
 const b=await readFile(file);assert.equal(b.toString('ascii',0,4),'glTF',name);assert.equal(b.readUInt32LE(4),2,name);assert.equal(b.readUInt32LE(8),b.length,name);
 assert.equal(b.toString('ascii',16,20),'JSON',name);
 const gltf=JSON.parse(b.toString('utf8',20,20+b.readUInt32LE(12)));
 for(const resource of [...(gltf.buffers??[]),...(gltf.images??[])])assert.ok(!resource.uri||resource.uri.startsWith('data:'),'external asset dependency in '+name);
 assert.ok(!gltf.extensionsRequired?.some(x=>/draco|basisu|meshopt/i.test(x)),'unconfigured external decoder in '+name);
 models++;images+=gltf.images?.length??0;clips+=gltf.animations?.length??0;
}
for(const name of ['credits.txt','people-credits.txt','city-credits.txt','cafe-credits.txt','anton-license.txt','plex-license.txt'])assert.ok((await readFile(new URL(name,directory),'utf8')).length>100,name);
console.log(JSON.stringify({ok:true,models,embeddedImages:images,animationClips:clips,assetBytes:bytes,licensing:'notices present; source declarations require owner review'}));
