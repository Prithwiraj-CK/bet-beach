// Decode real target geometry for CPU skinning checks and local asset previews.
// Texture removal is optional and only used for numerical tests, never promoted
// to game assets or represented as the character's finished appearance.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import draco from 'draco3dgltf';
import { resolve } from 'node:path';
import { writeFileSync } from 'node:fs';

let io;
export async function targetIO(){
  if(!io)io=new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'draco3d.decoder':await draco.createDecoderModule()});
  return io;
}
export async function decodeTarget(path,{withoutTextures=false}={}){
  const io=await targetIO(),doc=await io.read(path);
  doc.getRoot().listExtensionsUsed().filter(e=>e.extensionName==='KHR_draco_mesh_compression').forEach(e=>e.dispose());
  if(withoutTextures){
    for(const material of doc.getRoot().listMaterials()){
      material.setBaseColorTexture(null).setNormalTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null).setEmissiveTexture(null);
    }
    doc.getRoot().listTextures().forEach(t=>t.dispose());
    doc.getRoot().listExtensionsUsed().filter(e=>e.extensionName==='KHR_texture_basisu').forEach(e=>e.dispose());
  }
  return {doc,bytes:await io.writeBinary(doc)};
}
if(process.argv[1]&&resolve(process.argv[1])===import.meta.filename){
  const [source,out]=process.argv.slice(2);
  if(!source||!out)throw Error('Usage: node scripts/animations/decode-target.mjs SOURCE_GLB OUTPUT_GLB');
  writeFileSync(out,(await decodeTarget(source)).bytes);
  console.log('Decoded original geometry and retained original materials/images for a local preview.');
}
