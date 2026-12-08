import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { MathUtils, Vector2 } from 'three';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { local } from './state';
import {createTVAlphaPasses} from './TVAlpha';
import {useUI} from './store';
import {attachSceneDepth,SceneDepthAO} from './SceneDepthAO';

export default function Cinematic() {
  const { gl, scene, camera } = useThree();
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const resort=useUI(s=>s.zone==='sol-resort');
  const effects = useMemo(() => {
    const composer = new EffectComposer(gl);
    const scenePass = new RenderPass(scene, camera);
    if(resort)attachSceneDepth([composer.renderTarget1,composer.renderTarget2]);
    const ao = resort?new SceneDepthAO(scene,camera,320,180):new GTAOPass(scene, camera, 320, 180);
    if(resort)ao.setGBuffer(composer.readBuffer.depthTexture!);
    ao.updateGtaoMaterial({ radius: 0.42, thickness: 1, samples: 8 });
    ao.updatePdMaterial({ samples: 8, radius: 5 });
    ao.blendIntensity = 0.29;
    const focus = new BokehPass(scene, camera, { focus: 7, aperture: 0.0013, maxblur: 0.003 });
    focus.enabled=!resort;
    const bloom = new UnrealBloomPass(new Vector2(320, 180), resort?0.045:0.16, 0.3, 1.04);
    const alpha=createTVAlphaPasses();
    const passes = [scenePass,alpha.coverage, ao, focus, bloom, new OutputPass(),alpha.restore];
    passes.forEach((pass) => composer.addPass(pass));
    return { composer, passes, ao, focus, bloom,alpha };
  }, [gl, scene, camera,resort]);
  useEffect(() => () => {
    effects.passes.forEach((pass) => pass.dispose());
    effects.composer.dispose();
  }, [effects]);
  useEffect(()=>{
    gl.domElement.dataset.postprocessing=resort?'ao-bloom':'ao-focus-bloom';
    return()=>{delete gl.domElement.dataset.postprocessing;};
  },[gl,resort]);
  useEffect(() => {
    const scale = Math.min(1, dpr);
    effects.composer.setPixelRatio(scale);
    effects.composer.setSize(size.width, size.height);
    effects.ao.setSize(Math.round(size.width * scale * 0.52), Math.round(size.height * scale * 0.52));
  }, [effects, size.width, size.height, dpr]);

  const performance = useRef({ average: 1 / 60, nextCheck: 5, stage: 0 });
  useFrame(({ clock }, dt) => {
    const sample = performance.current;
    if (!document.hidden && dt < 0.4) sample.average = MathUtils.damp(sample.average, dt, 1.8, dt);
    if (clock.elapsedTime >= sample.nextCheck) {
      sample.nextCheck = clock.elapsedTime + 3.5;
      if (sample.average > 0.024 && sample.stage < 3) {
        sample.stage++;
        effects.focus.enabled = false;
        effects.ao.enabled = sample.stage < 2;
        effects.bloom.enabled = sample.stage < 3;
      }
      gl.domElement.dataset.postprocessing=sample.stage===3?'off':effects.ao.enabled?(effects.focus.enabled?'ao-focus-bloom':'ao-bloom'):'bloom';
    }
    if (sample.stage === 3 && !resort) {
      gl.render(scene, camera);
      return;
    }
    // Resort fallback retains the scene/output targets, so tone-mapping program
    // variants don't all rebuild at the moment the machine is already overloaded.
    const distance = Math.hypot(camera.position.x - local.rx, camera.position.y - 1.5, camera.position.z - local.rz);
    const focus = (effects.focus.uniforms as { focus: { value: number } }).focus;
    focus.value = MathUtils.damp(focus.value, Math.max(4, distance + 1.7), 8, dt);
    const screenWindow = gl.domElement.dataset.tvDepth === 'media' || gl.domElement.dataset.deskWindow === 'on';
    effects.alpha.coverage.enabled = screenWindow;
    effects.alpha.restore.enabled = screenWindow;
    effects.composer.render(dt);
  }, 1);
  return null;
}
