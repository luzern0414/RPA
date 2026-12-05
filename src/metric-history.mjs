import {shanghaiDay} from './acquisition-history.mjs';
export function recordMetric(owner,name,value,at,coverage=1){
  if(!Number.isFinite(value)||value<0)return;
  const day=shanghaiDay(at);if(!day)return;
  const history=owner.metricHistory??={};
  const rows=history[name]??=[];
  const item={day,value,at,coverage};
  if(rows.at(-1)?.day===day)rows[rows.length-1]=item;
  else{rows.push(item);if(rows.length>366)rows.shift();}
}
