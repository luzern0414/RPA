// Defined before changing the engine. The holdout is kept out of the development loop.
// Each scenario includes independently labelled positive and negative titles; no real accounts.
export const development=[
 ['剧院 灯 维修',['剧院里坏掉的灯如何维修','维修剧院舞台的灯'],['剧院座椅维修','公园灯维修']],
 ['冷库 温度 异常 报警 短信 通知',['冷库的温度异常会用短信报警通知值班员'],['冷库温度异常报警用邮件通知','冷库温度正常时的短信报警通知']],
 ['画廊 展品 保险',['展品保险是画廊自己购买的吗','画廊从业记录 #展品保险'],['画廊展品布置 #明星保险品牌周年庆','日常无关的短片 #画廊 #展品 #保险']],
 ['RFID 标签 盘点',['用ＲＦＩＤ盘点库里的标签'],['SuperRFID 的标签盘点']],
 ['展览馆 空调 巡检',['展览馆巡检日记 #空调巡检'],['展览馆开门随拍 #某空调品牌代言 #巡检达人生日']],
 ['怎么 如何',[],['怎么 如何','日常笔记']],
];
export const holdout=[
 ['矿山 泵 维护',['维护矿山排水用的泵','矿山泵的维护记录'],['矿山道路维护','市政水泵维护']],
 ['码头 箱 温度 校准 证书 复核',['码头冷藏箱的温度校准证书如何复核'],['码头冷藏箱的温度检测证书如何复核','码头温度校准证书复核流程']],
 ['书店 教材 退货',['教材退货时书店要核对什么','书店运营记录 #教材退货'],['书店教材上新 #极速退货品牌大使','假期晒图 #书店 #教材 #退货']],
 ['学校 桌 采购',['学校新一批桌椅采购记录'],['学校采购文具','酒店桌布采购']],
 ['B2B 订单 审核',['订单审核怎么在Ｂ２Ｂ系统里做'],['CB2B 订单审核','B2B 订单归档']],
 ['酒店 客房 冰箱 清洗 费用 结算',['酒店客房的冰箱清洗费用如何结算'],['酒店客房的地毯清洗费用如何结算','酒店客房冰箱安装费用如何结算']],
 ['剧组 道具 租赁',['剧组如何租赁拍摄道具','剧组日记 #道具租赁'],['剧组整理了拍摄道具 #租赁公司团建','晒猫 #剧组 #道具 #租赁']],
 ['如何 怎么',[],['如何 怎么','其他词']],
];
export function score(rows,make){
 let tp=0,fp=0,fn=0,tn=0;const errors=[];
 for(const [query,yes,no] of rows){
  const match=make(query);
  for(const [expected,items] of [[true,yes],[false,no]])for(const title of items){
   const actual=match(title);
   if(actual&&expected)tp++;else if(actual)fp++;else if(expected)fn++;else tn++;
   if(actual!==expected)errors.push({query,title,expected});
  }
 }
 return {tp,fp,fn,tn,errors};
}
