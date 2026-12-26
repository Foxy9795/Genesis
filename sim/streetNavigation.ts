import type {WorldBoxState} from '../types';
import {isSegmentWalkable} from './pathfinding';
import {blockingBuilding, type indexBuildingFootprints} from './buildingFootprints';

// Fine local search for streets too narrow to appear on the regional terrain grid.
const STREET_WIDTH = 33;
const streetParent = new Int16Array(STREET_WIDTH ** 2);
const streetQueue = new Int16Array(streetParent.length);
const streetSteps = [[0,1],[1,0],[0,-1],[-1,0],[1,1],[1,-1],[-1,-1],[-1,1]];
export function routeAroundBuildings(state: WorldBoxState, grid: ReturnType<typeof indexBuildingFootprints>, x: number, z: number, toX: number, toZ: number) {
  const distance = Math.hypot(toX-x,toZ-z);
  if (distance < .5) return [];
  const reach = Math.min(22,distance);
  const end = {x:x+(toX-x)*reach/distance,z:z+(toZ-z)*reach/distance};
  if (blockingBuilding(grid,end.x,end.z,end.x,end.z)) return [];
  const clear = (ax:number, az:number, bx:number, bz:number) =>
    Math.abs(bx)<=state.worldSize*.48 && Math.abs(bz)<=state.worldSize*.48 &&
    !blockingBuilding(grid,ax,az,bx,bz,.09) && isSegmentWalkable(state,ax,az,bx,bz);
  const half = STREET_WIDTH >> 1;
  const start = half*STREET_WIDTH+half;
  const worldX = (i:number) => x+(i%STREET_WIDTH-half)*1.25;
  const worldZ = (i:number) => z+(Math.floor(i/STREET_WIDTH)-half)*1.25;
  streetParent.fill(-1);
  streetParent[start]=start;
  streetQueue[0]=start;
  let written=1;
  for (let read=0;read<written;read++) {
    const here=streetQueue[read], col=here%STREET_WIDTH, row=Math.floor(here/STREET_WIDTH);
    const px=worldX(here), pz=worldZ(here);
    if (here!==start && clear(px,pz,end.x,end.z)) {
      const path=[end];
      for (let i=here;i!==start;i=streetParent[i]) {
        const parent=streetParent[i], last=path[path.length-1];
        if (!clear(worldX(parent),worldZ(parent),last.x,last.z)) path.push({x:worldX(i),z:worldZ(i)});
      }
      return path.reverse();
    }
    for (const [dx,dz] of streetSteps) {
      const nx=col+dx,nz=row+dz,next=nz*STREET_WIDTH+nx;
      if (nx<0||nz<0||nx>=STREET_WIDTH||nz>=STREET_WIDTH||streetParent[next]!==-1) continue;
      if (!clear(px,pz,worldX(next),worldZ(next))) continue;
      streetParent[next]=here;
      streetQueue[written++]=next;
    }
  }
  return [];
}
