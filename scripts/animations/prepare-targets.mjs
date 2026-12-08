// Build a skeleton-only Unity project from the ACTUAL glTF transforms.
// No mesh/image changes and no guessed muscle-to-Euler conversion.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { Object3D, Quaternion, Vector3 } from 'three';

export const TARGETS = ['player-woman', 'player-base', 'player-woman-low', 'player-base-low'];

export function prepareTarget(bytes, target) {
  if (bytes.readUInt32LE(0) !== 0x46546c67 || bytes.readUInt32LE(4) !== 2) throw Error('Expected glTF 2 GLB');
  const doc = JSON.parse(bytes.subarray(20, 20+bytes.readUInt32LE(12)));
  const nodes = doc.nodes.map(n => {
    if (n.matrix) throw Error('Matrix nodes require explicit decomposition before humanoid calibration');
    const o = new Object3D();
    o.name = n.name;
    o.position.fromArray(n.translation ?? [0,0,0]);
    o.quaternion.fromArray(n.rotation ?? [0,0,0,1]);
    o.scale.fromArray(n.scale ?? [1,1,1]);
    return o;
  });
  doc.nodes.forEach((n,i) => n.children?.forEach(c => nodes[i].add(nodes[c])));
  const root = new Object3D();
  for (const node of nodes) if (!node.parent) root.add(node);
  root.updateMatrixWorld(true);
  const get = name => {
    const matches = nodes.filter(n => n.name === name);
    if (matches.length !== 1) throw Error(`Expected unique bone ${name} in ${target}`);
    return matches[0];
  };
  // Unity's humanoid avatar builder needs a calibrated T pose. Keep the source
  // bind transforms separately; moving the calibration skeleton never edits GLBs.
  const aim = (boneName, endName, direction) => {
    const bone = get(boneName), end = get(endName);
    const axis = end.getWorldPosition(new Vector3()).sub(bone.getWorldPosition(new Vector3())).normalize();
    const q = new Quaternion().setFromUnitVectors(axis, direction).multiply(bone.getWorldQuaternion(new Quaternion()));
    bone.quaternion.copy(bone.parent.getWorldQuaternion(new Quaternion()).invert().multiply(q));
    root.updateMatrixWorld(true);
  };
  for (const side of ['left', 'right']) {
    const sign = Math.sign(get(side+'UpperArm').getWorldPosition(new Vector3()).x-get('hips').getWorldPosition(new Vector3()).x);
    if (!sign) throw Error('Cannot determine T-pose arm direction');
    for (const [bone,end] of [['UpperArm','LowerArm'],['LowerArm','Hand']]) aim(side+bone,side+end,new Vector3(sign,0,0));
    for (const [bone,end] of [['UpperLeg','LowerLeg'],['LowerLeg','Foot']]) aim(side+bone,side+end,new Vector3(0,-1,0));
  }
  const simple=target.startsWith('bartender-');
  const map = simple ? {Hips:'hips',Spine:'spine',Chest:'chest',Neck:'neck',Head:'head'} : { Hips:'hips', Spine:'spine', Chest:target.startsWith('player-')?'Spine01':'spine_02', UpperChest:'chest', Neck:'neck', Head:'head' };
  for (const side of ['Left', 'Right']) {
    const s = side.toLowerCase();
    for (const part of ['UpperArm','LowerArm','Hand','UpperLeg','LowerLeg','Foot']) map[side+part] = s+part;
    if(!simple)map[side+'Shoulder'] = target.startsWith('player-') ? side+'Shoulder' : `clavicle_${side==='Left'?'l':'r'}`;
    if(!simple)map[side+'Toes'] = target.startsWith('player-') ? side+'ToeBase' : `ball_${side==='Left'?'l':'r'}`;
    if (!simple && !target.startsWith('player-')) {
      for (const [finger, prefix] of [['Thumb','thumb'],['Index','index'],['Middle','middle'],['Ring','ring'],['Little','pinky']]) {
        for (const [i,segment] of ['Proximal','Intermediate','Distal'].entries()) map[side+finger+segment] = `${prefix}_0${i+1}_${side==='Left'?'l':'r'}`;
      }
    }
  }
  for (const name of Object.values(map)) get(name);
  const selected = new Set();
  for(const skin of doc.skins ?? []) for(const joint of skin.joints) {
    for(let node=nodes[joint];node&&node!==root;node=node.parent) selected.add(node);
  }
  const skeleton=nodes.filter(n=>selected.has(n));
  return { target, targetSha256:createHash('sha256').update(bytes).digest('hex'),
    coordinateSystem:'Unity left-handed, reflected glTF X; meters follow ancestor scales',
    missingHumanoidBones: simple ? ['shoulders','toes','fingers','eyes','jaw'] : target.startsWith('player-') ? ['fingers','eyes','jaw'] : ['eyes','jaw'],
    human:Object.entries(map).map(([humanName,boneName])=>({humanName,boneName})),
    nodes:skeleton.map(n=>({name:n.name, parent:n.parent===root?-1:skeleton.indexOf(n.parent),
      position:[-n.position.x,n.position.y,n.position.z], rotation:[n.quaternion.x,-n.quaternion.y,-n.quaternion.z,n.quaternion.w],
      scale:n.scale.toArray(), sourceIndex:nodes.indexOf(n)})),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [projectPath, clipsPath] = process.argv.slice(2);
  if (!projectPath || !clipsPath) throw Error('Usage: node scripts/animations/prepare-targets.mjs WORK_UNITY_PROJECT EXTRACTED_CLIPS_DIR');
  const project=resolve(projectPath);
  for (const dir of ['Assets/Editor','Assets/Input','Assets/Clips','Packages','ProjectSettings']) mkdirSync(project+'/'+dir,{recursive:true});
  writeFileSync(project+'/Packages/manifest.json',JSON.stringify({dependencies:{'com.unity.modules.animation':'1.0.0','com.unity.modules.director':'1.0.0'}},null,2));
  for (const target of TARGETS) {
    writeFileSync(`${project}/Assets/Input/${target}.json`,JSON.stringify(prepareTarget(readFileSync(`client/public/avatars/${target}.glb`),target),null,2));
  }
  for (const role of ['Female','Male']) {
    const name=`${role}_Standing_Lotus_Loop0.anim`;
    copyFileSync(resolve(clipsPath,name),project+'/Assets/Clips/'+name);
  }
  copyFileSync(resolve(dirname(import.meta.filename),'unity/BakeHumanoid.cs'),project+'/Assets/Editor/BakeHumanoid.cs');
  console.log('Prepared skeletons and exact original clips in '+project+'. No animations baked yet.');
}
