// The scope identifies the thing the action refers to. A venue word elsewhere
// in the title is insufficient evidence for a different activity.
const operations=[
 {
  place:/酒店|宾馆|旅馆|住宿|民宿/u,
  query:/保洁|清扫|打扫|收拾/u,
  object:/客房|退房|空房|房间|客人/u,
  goal:/客房|退房/u,
  phrase:'客房保洁',
  evidence:/客房(?:的|日常|每日|每日的|交接时(?:逐项)?核实)?(?:保洁|清扫|打扫)|(?:清扫|打扫|收拾)(?:一间|每间|空出来的|酒店的|宾馆的)?(?:客房|空房子?|房间)|空房子?(?:如何|怎么|怎样|需要|要)?(?:打扫|清扫|收拾)|退房(?:以|之)?后(?:[，,]?(?:谁来|怎么|怎样|安排|阿姨|店员|员工|开始|重新|要|做)){0,5}(?:打扫|清扫|收拾|保洁)|退房[^。；!?！？]{0,19}(?:打扫|清扫)(?:空出来的|一间)?(?:客房|空房|房间)/u,
  inherentContext:true,
 },
 {
  place:/洗衣店|干洗店|干洗门店/u,
  query:/核对|交接|签收|交还|确认|取衣/u,
  object:/取衣(?!架)|衣物|签收|交接/u,
  goal:/衣物|衣服|取衣/u,
  phrase:'衣物交接',
  evidence:/衣物(?:的)?(?:交接|签收|取件)|取衣(?!架)(?:核对|交接|签收)|领(?:衣|大衣|外套)[^。；!?！？]{0,22}(?:交给|核对|确认)|(?:取衣(?!架)|衣物拿回家)[^。；!?！？]{0,25}(?:签收|核对(?:订单|件数|衬衣|衣服|外套|编号))|(?:核对|逐件核对)[^，。；!?！？]{0,6}(?:衣物|衣服|外套|数量|编号|件数)|(?:清洗|洗)好的(?:外套|衣物|衣服)[^。；!?！？]{0,15}(?:交还|交给)客/u,
  inferredPlace:/清洗好的(?:外套|衣物|衣服)[^。；!?！？]{0,15}交还客/u,
 },
 {
  place:/汽修(?:厂|车间|门店)?|汽车修理厂|修车店|修理厂|维修(?:门店|接待)/u,
  query:/分配|分派|派工|派单|指派/u,
  object:/车辆|汽车|汽修|工单|维修|任务/u,
  goal:/车辆|汽车|工单/u,
  phrase:'维修派工',
  evidence:/(?:工单|维修任务|维修业务)[^，,。；!?！？]{0,12}(?:派工|派单|分配|分派)|(?:给|向)[^，,。；!?！？]{0,10}(?:师傅|技师|工位)[^，,。；!?！？]{0,4}(?:分活|派单|派工)|(?:派单|派工|分配|指派)[^，,。；!?！？]{0,8}(?:给|让)?[^，,。；!?！？]{0,5}(?:技师|师傅|工位)|指派技师接车/u,
 },
 {
  place:/眼镜店|配镜(?:门店|店)?|配眼镜(?:的店)?/u,
  query:/验收|到货|检查|核对|收货/u,
  object:/镜片/u,
  goal:/镜片/u,
  phrase:'镜片验收',
  evidence:/镜片(?:的|刚|已经)?(?:验收|收货|到货检查)|(?:收货单|入货|到货记录)[^。；!?！？]{0,20}镜片[^。；!?！？]{0,12}(?:核对|检查|确认)|(?:镜片(?:刚)?到货|(?:收到|送来)[^，。；!?！？]{0,9}镜片)[^。；!?！？]{0,22}(?:检查(?:包装|划痕|确认|哪几项|度数|镜片|有没有)|先查度数)|镜片[^。；!?！？]{0,12}(?:查度数|查划痕|检查(?:包装|划痕|度数|镜片))/u,
  inferredPlace:/新(?:送来|到货)的(?:近视|远视|散光)镜片[^。；!?！？]{0,16}(?:店员|营业员)/u,
 },
 {
  place:/自习室|自习场所|学习室|学习空间/u,
  query:/预约|预订|订座|占位|留位/u,
  object:/座位|订座|预约|预订/u,
  goal:/座位/u,
  phrase:'座位预约',
  evidence:/(?:座位|空位|位置)(?:的)?(?:预约|预订)|(?:订座|预约|预订)(?:今天|明天|后天|周[一二三四五六日天]|靠窗|带电源|的|一?个|空着的|可以|能|吗|了|以后|想|来|要){0,6}(?:座位|位置|空位)|(?:留|占)(?:一?个)?(?:空位|位子|座位)|(?<!餐馆|餐厅|饭店|咖啡馆|外卖)订座(?!服务员)/u,
  foreignBooking:/(?:餐馆|餐厅|饭店|咖啡馆)[^，。；!?！？]{0,5}(?:订座|预约)/u,
 },
 {
  place:/照相馆|影楼|摄影(?:工作室|门店|店)|拍摄门店/u,
  query:/选片|挑选|挑照片|挑婚纱照/u,
  object:/照片|选片|底片|精修|婚纱照/u,
  goal:/照片|选片|精修/u,
  phrase:'选片',
  evidence:/(?:照相馆|影楼|摄影(?:工作室|门店|店))(?:的)?选片|(?:挑选?|筛选)(?:要精修的|想要的|要的|写真|婚纱)?(?:照片|婚纱照|相片)|(?:底片|照片)[^，。；!?！？]{0,10}选[^，。；!?！？]{0,7}(?:张|精修)/u,
 },
 {
  place:/琴房|琴行|音乐教室|练琴(?:房|室|房间)/u,
  query:/预约|预订|订房/u,
  object:/琴房|练琴|房间|时段/u,
  goal:/练琴|琴房/u,
  phrase:'琴房预约',
  evidence:/琴房(?:的)?(?:预约|预订)|(?:预约|预订)(?:一个|一间|明天的|今晚的)?(?:琴房|练琴室|练琴房间)|(?:订|留)(?:了)?(?:明晚|今晚|明天)?(?:的|一间|一个)?(?:练琴室|练琴房|房间)|琴房的?(?:练习|练琴)时间[^，。；!?！？]{0,10}(?:改到|改期|挪到)/u,
 },
 {
  place:/自行车|单车|两轮车|山地车|公路车|骑友|骑行车/u,
  query:/取车|领车|交付|领修好的/u,
  object:/维修|送修|修好/u,
  goal:/自行车|单车/u,
  phrase:'维修取车',
  evidence:/(?:维修|修好|修完)(?:后|了|的)?(?:取车|领车|交付)|(?:修好|修完)[^。；!?！？]{0,25}(?:来领|来取|来拿|凭单|核对交付)|(?:送修|换完刹车)[^。；!?！？]{0,25}(?:店里取|店里领|交车)|(?:通知|提醒)[^。；!?！？]{0,14}(?:领|取|拿)修好的/u,
 },
 {
  place:/印刷(?:工?厂|品)?|图文快印/u,
  query:/报价/u,
  object:/订单/u,
  goal:/订单/u,
  phrase:'印刷订单报价',
  minimumVersion:11,
  scopeEvidence:/订单|接单/u,
  evidence:/^\s*印刷(?:工?厂)?\s*订单(?:的)?\s*报价\s*$|(?:如何|怎样|怎么)(?:给客户|向客户)?报价|报价(?:单)?(?:的)?(?:流程|方法|步骤|规则|依据|公式|明细|拆解|必填项)|(?:按(?:照)?|根据)(?:实际)?(?:纸张|纸材|用纸|印量|印数|数量|克重|装订|工艺|成本)[^。；!?！？]{0,30}报价|(?:核算|计算|拆解)(?:订单的?)?(?:纸价|纸张|成本|材料费|单价|工艺费)[^。；!?！？]{0,24}报价/u,
 },
];

export function searchOperation(phrase){
 const compact=phrase.replaceAll(' ','');
 return operations.find(op=>op.place.test(compact)&&op.query.test(compact)&&op.object.test(compact));
}

export function operationQualifiers(operation,phrase){
 return [operation.place,operation.query,operation.object].reduce((rest,part)=>
  rest.replace(new RegExp(part.source,'gu'),' '),phrase);
}

export function operationMatches(operation,prose,tags,qualifies){
 return prose.split(/[。；;!?！？\n]/u).some(sentence=>{
  if(!qualifies(sentence))return false;
  if(operation.inferredPlace?.test(sentence))return true;
  const inScope=operation.place.test(sentence)||
    operation.inherentContext&&(operation.place.test(prose)||tags.some(tag=>operation.place.test(tag)));
  if(!inScope||operation.scopeEvidence&&!operation.scopeEvidence.test(sentence)||operation.foreignBooking?.test(sentence))return false;
  return operation.evidence.test(sentence);
 });
}

export function operationQuery(industry,goal){
 const op=operations.find(rule=>(rule.place.test(industry)||rule.place.test(goal))&&rule.query.test(goal)&&rule.goal.test(goal));
 if(!op)return '';
 if(op.place.test(op.phrase))return op.phrase;
 const label=industry.replace(/维修店$/u,'');
 return (op.place.test(label)?label:industry)+op.phrase;
}
