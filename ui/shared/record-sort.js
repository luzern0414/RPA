import {orderRecords} from './record-order.mjs';
(() => {
  window.dealerRecordSort = (fields, {time, reset = () => {}} = {}) => {
    const key = Vue.ref(Object.hasOwn(fields,'time')?'time':Object.keys(fields)[0]);
    const direction = Vue.ref(key.value==='time'?'descending':'ascending');
    function toggle(next) {
      direction.value = key.value===next ? (direction.value==='ascending'?'descending':'ascending') :
        ['time','score'].includes(next)?'descending':'ascending';
      key.value = next;
      reset();
    }
    function sorted(rows) {
      return orderRecords(rows,fields[key.value],time,direction.value);
    }
    return {toggle, sorted, selection:()=>({sortBy:key.value,direction:direction.value}),aria:column=>key.value===column?direction.value:undefined};
  };
  window.DealerSortHeader = {
    props:['sort','column','label'],
    template:`<th scope="col" :aria-sort="sort.aria(column)"><button type="button" class="record-sort-button" aria-description="可排序" @click="sort.toggle(column)">{{label}}<span class="record-sort-indicator" aria-hidden="true"></span></button></th>`
  };
})();
