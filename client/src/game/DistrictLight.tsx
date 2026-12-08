import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { cloudAt, districtHour, rainAt, solarElevation } from './districtWeather';
import { local } from './state';

const shadowSize = 1024;
const shadowRadius = 22;
const up = new THREE.Vector3(0, 1, 0);
const side = new THREE.Vector3();
const vertical = new THREE.Vector3();
const direction = new THREE.Vector3(-0.52, 0.57, 0.64).normalize();
const centre = new THREE.Vector3();
const sunlight = new THREE.Color('#fff1dc');
const twilight = new THREE.Color('#ffad71');
const moonlight = new THREE.Color('#9baed7');
const daytimeSky = new THREE.Color('#dbe9ff');
const nightSky = new THREE.Color('#8698be');
const nightGround = new THREE.Color('#64687b');
const daytimeFog = new THREE.Color('#b5c4d0');
const duskFog = new THREE.Color('#c88d76');
const overcastFog = new THREE.Color('#8094a5');
const nightFog = new THREE.Color('#25354c');
const clearSky = new THREE.Color('#9bb7d3');
const lowNightSky = new THREE.Color('#132136');

/** Sun, sky fill and fog for the island: a strong, warm sun and a fine shadow map. */
export function DistrictLight({ shadowHz, mapSize = shadowSize }: { shadowHz: number; mapSize?: number }) {
  const sun = useRef<THREE.DirectionalLight>(null);
  const ambient = useRef<THREE.HemisphereLight>(null);
  const fog = useRef<THREE.Fog>(null);
  const nextUpdate = useRef(0);
  const nextShadow = useRef(0);

  useFrame(({ clock, scene }) => {
    const light = sun.current;
    if (!light || !ambient.current || !fog.current) return;
    const now = clock.elapsedTime;
    const refreshLight = now >= nextUpdate.current;
    if (refreshLight) {
      nextUpdate.current = now + 0.12;
      const hour = districtHour();
      const rain = rainAt(hour);
      const elevation = solarElevation(hour);
      const day = THREE.MathUtils.smoothstep(elevation, -0.16, 0.34);
      const highSun = THREE.MathUtils.smoothstep(elevation, 0.08, 0.69);
      const dusk = day * (1 - highSun) * (1 - rain);
      const azimuth = -.68 + (hour - 14.3) * .19;
      direction.set(Math.sin(azimuth), 0.12 + 0.67 * Math.max(0, elevation), Math.cos(azimuth)).normalize();
      light.color.copy(moonlight).lerp(twilight, day).lerp(sunlight, highSun).lerp(overcastFog, rain * 0.50);
      light.intensity = (0.30 + day * (0.45 + 1.53 * highSun) * (1 - rain * 0.69)) * 1.27 * (1 - Math.max(0, cloudAt(hour) - rain) * .55);
      ambient.current.color.copy(nightSky).lerp(daytimeSky, day).lerp(overcastFog, rain * 0.46);
      ambient.current.intensity = (0.48 + 0.39 * day) * .69;
      ambient.current.color.lerp(light.color, .12);
      ambient.current.groundColor.set('#b79f7c').lerp(nightGround, 1 - day);
      fog.current.color.copy(nightFog).lerp(daytimeFog, day).lerp(duskFog, dusk * 0.80).lerp(overcastFog, rain * 0.75);
      fog.current.near = 65 - 33 * rain;
      fog.current.far = 244 - 78 * rain;
      scene.backgroundIntensity = (0.038 + day * 0.722) * (1 - rain * 0.56);
      scene.backgroundBlurriness = Math.max(rain * 0.26, (1 - day) * 0.36);
      if (scene.background instanceof THREE.Color) {
        scene.background.copy(lowNightSky).lerp(clearSky, day).lerp(duskFog, dusk * 0.56).lerp(overcastFog, rain);
      }
    }
    if (shadowHz > 0 ? now < nextShadow.current : !refreshLight) return;
    nextShadow.current = now + 1 / Math.max(1, shadowHz);
    // Keep the real shadow map aligned to texels while the camera follows the player.
    centre.set(local.rx, 0, local.rz);
    if (shadowHz > 0) {
      const radius = shadowRadius;
      side.crossVectors(up, direction).normalize();
      vertical.crossVectors(direction, side);
      const x = centre.dot(side), y = centre.dot(vertical), step = 2 * radius / mapSize;
      centre.addScaledVector(side, Math.round(x / step) * step - x);
      centre.addScaledVector(vertical, Math.round(y / step) * step - y);
      light.shadow.needsUpdate = true;
    }
    light.position.copy(centre).addScaledVector(direction, 80);
    light.target.position.copy(centre);
    light.target.updateMatrixWorld();
  }, -0.8);

  return <>
    <fog ref={fog} attach="fog" args={['#b5c4d0', 65, 244]} />
    <hemisphereLight ref={ambient} args={['#dbe9ff', '#918178', 0.87]} />
    <directionalLight
      ref={sun}
      color="#fff1dc"
      intensity={2.28}
      castShadow={shadowHz > 0}
      key={mapSize}
      shadow-mapSize={[mapSize, mapSize]}
      shadow-autoUpdate={false}
      shadow-bias={-0.0004}
      shadow-normalBias={0.03}
      shadow-camera-left={-shadowRadius}
      shadow-camera-right={shadowRadius}
      shadow-camera-top={shadowRadius}
      shadow-camera-bottom={-shadowRadius}
      shadow-camera-near={10}
      shadow-camera-far={200}
    />
  </>;
}
