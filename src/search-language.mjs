// Shared language data. Topic presets carry queries; no preset ID or platform selects an algorithm.
export const filler=new Set('的 了 是 有 在 和 与 想 找 做 求 该 能 要 也 还 再 至 很 怎样 寻找 可以 一起 还是 有没有 以及 怎么 如何 什么 靠谱 希望 相关 需要 想找 推荐 觉得 自己 哪些 公开 表达 我们 一个 找人 需求 想要 想知道 关于 方面 总是 经常 到底 请问 应该 怎么做 总 老是'.split(' '));
export const audience=new Set(['店主','商户','用户','客户']);
export const workActions=new Set('登记 交接 签收 排班 领用 验收 取件 派单 检修 维修 修补 清扫 核对 预约 预订 入库 归还 消毒 点检 检查 清点 交付'.split(' '));
export const compounds='小程序 美甲店 宠物店 烘焙店 服装店 图书馆 门店 客服 售后 工单 报修 修补 选址 团课 团操 储值 充值 调拨 盘点 进销存 排班'.split(' ');
const booking=['预约','约课','约不上','约不到','约满','怎么约','如何约'];
const partnerTitles=['合伙人','联合创始人'];
// The business function must describe the partner's own role or assigned responsibility.
const partnerRoles=[['技术','研发|开发'],['产品','设计|规划'],['运营','管理'],['销售','管理']].flatMap(([role,work])=>{
 const responsibility=`${role}(?:${work})?`;
 const linked=title=>`(?:懂|负责)${responsibility}的(?:创业)?${title}|${title}(?:主要|专门)?负责${responsibility}(?!\\p{Script=Han})`;
 return partnerTitles.map(title=>{
  // A cofounder can satisfy a partner search. A cofounder search needs explicit founding evidence.
  const evidence=title==='合伙人'?`(?:${partnerTitles.join('|')})`:title;
  return {
   keys:[role+title],
   forms:[new RegExp(`${role}${evidence}|${linked(evidence)}`,'u')],
   queryPattern:new RegExp(`${role}\\s*${title}|${linked(title)}`,'gu'),
   minimumVersion:12,
  };
 });
});

export function normalizePartnerRoleQuery(phrase){
 if(!phrase.includes('合伙人')&&!phrase.includes('联合创始人'))return phrase;
 for(const {keys,queryPattern} of partnerRoles)phrase=phrase.replace(queryPattern,keys[0]);
 return phrase;
}

// Each row describes substitutable wording and, where necessary, the context that licenses it.
export const equivalences=[
 ...partnerRoles,
 {keys:['归还'],forms:['归还','交还',/还给(?=\p{Script=Han})/u,/(?:退房|离场|使用结束)[\p{Script=Han}\p{Nd}]{0,12}交给谁/u]},
 {keys:['图书'],context:/修补/u,forms:[/图书(?!馆)|书籍|书本|藏书|书页/u]},
 {keys:['破损','损坏','受损'],context:/修补/u,forms:['破损','损坏','受损',/破了|破掉|撕破/u]},
 // 成本核算 is a single ICU token. In verbal order the object must remain attached
 // to 核算 in the same noun phrase; a second activity or a different tag cannot supply it.
 {keys:['成本核算'],forms:['成本核算',/核算(?:(?!并|而|但|以及|不|降低|压低|控制|减少|节省|削减|提高)[\p{Script=Han}\p{Nd}]){0,18}成本/u]},
 {keys:['美容院'],forms:['美容院',/(?<!汽车|宠物|爱车)美容店/u]},
 {keys:['预约'],context:/美容院|美容店/u,forms:['预约','约客']},
 {keys:['冲突'],context:/预约|排班|档期|时间/u,forms:['冲突','撞期','撞单','撞时间',/(?:时间|档期|时段|排期)(?:重叠|撞车)/u]},
 {keys:['储值'],context:/会员|余额|卡/u,forms:['储值','充值']},
 {keys:['团课','团操'],context:/健身房/u,forms:['团课','团操']},
 {keys:booking,context:/团课|团操/u,forms:booking},
 {keys:['盘点'],context:/库存/u,forms:['盘点','清点','盘库']},
];
// A compact form can end in a character that also begins an unrelated word.
export const spellings=[
 {short:'报修单',full:'报修工单',forms:['单','单据','单号','单子'],except:/^单次(?:收|计|费|报修|服务)/u},
];
// A standalone topic tag may contain one neutral prefix or suffix around the query concepts.
export const tagAffixes={prefix:/^小/u,suffix:/(?:流程|规则|候补|名额|时间|系统|设置|教程|经验|笔记|管理|故事)$/u};

// These labels alone do not establish a match. Require a business activity and
// the other query terms in the same sentence of this work.
export const ventureContext={
 label:/^(?:餐饮|零售|服装|电商|科技|实体|文创|农业|软件)创业(?:者|日记)?$/u,
 activity:/做(?:点|个)?小?生意|(?:筹备|准备|筹划)开店|开(?:一家|个)?新店|(?:找|招募|招)(?:门店|开店的?)合伙人|(?:创办|筹办)(?:一家)?(?:公司|企业|工作室)/u,
 excluded:/模拟|游戏|虚拟|剧情|小说|段子|角色扮演|不(?:想|再|打算)?(?:做|开|招|找)|没(?:有)?(?:做|开)/u,
};
