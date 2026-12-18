import { skyVolume, type SkyRequest, type SkyResult } from './towerSkyVolume';

const grid = skyVolume();
self.onmessage = ({ data }: MessageEvent<SkyRequest>) => {
  const { blocks, height, buffer } = data;
  if (blocks) grid.rebuild(blocks, height);
  grid.refine();
  grid.writeLight(buffer);
  self.postMessage({ buffer, bottom: grid.bottom } satisfies SkyResult, { transfer: [buffer.buffer] });
};
