// Relevance means the stated subject and its requested operation, regardless of whether the author is selling or buying.
// Fixed before changing the matcher. Fictional titles and no platform accounts or traffic.
export const precisionCases = [
  ['美容院预约总冲突', ['美容院的预约总是冲突怎么办','美容院预约老是撞期，怎么处理','预约冲突？美容院老板的排查笔记'], ['医院预约时间经常冲突','美容院的排班冲突怎么解决','美容院预约流程分享']],
  ['咖啡店会员储值', ['咖啡店的会员卡是怎么储值的','咖啡店给会员卡充值的流程'], ['健身房会员储值活动','咖啡店会员招募','咖啡店储值机器的安装']],
  ['创业项目合伙人', ['给创业项目找一位技术合伙人','合伙人如何评估一个创业项目'], ['我的创业项目复盘','创业时跟合伙人分账','项目合伙人的合同样本']],
  ['门店小程序开发', ['为门店开发自助小程序','这个小程序是门店自己开发的'], ['小程序开发入门','门店开业日记','程序开发与门店管理']],
  ['AI 客服售后', ['用ＡＩ接待售后客服咨询','售后和客服用 AI 怎么分工'], ['Paint 客服售后教程','普通客服处理售后','AI 客服排班']],
  ['仓库库存调拨', ['仓库核对库存后怎么调拨','库存调拨时仓库要做什么'], ['门店库存调拨流程','仓库盘点库存的办法','仓库怎么调拨人员']],
  ['宠物医院预约', ['在宠物医院给猫咪预约体检','预约宠物医院的真实经历'], ['我给自己预约了医院体检','宠物医院装修随记','预约美容院的心得']],
  ['咖啡店选址', ['咖啡店装修和选址的日记','选址前，咖啡店要看哪些数据'], ['咖啡店手冲入门','面包店选址日记']],
  ['CRM 客户回访', ['用 CRM 做客户电话回访','客户回访数据录入ＣＲＭ'], ['CRM 线索分配','客户回访活动总结','ScrmBridge 客户回访接口']],
  ['物业报修工单', ['物业用工单跟进业主报修','报修后如何看物业的工单'], ['物业保安巡更工单','设备报修工单','物业报修电话']],
  ...['物业报修单','物业报修工单'].map(query=>[query,
    ['物业的报修单怎么派给维修员','物业服务中心如何查业主报修单进度','小区物业报修单据一直没人接','查看物业报修单号','物业报修后，业主能在哪里看到工单？'],
    ['物业报修单位电话','物业报修单价怎么算','物业报修单独收费合理吗','物业报修单元门找谁','物业报修单次收费引争议','打印机售后报修单怎么查','物业巡更工单怎么查','业主给物业报修的电话']]),
  ['健身房团课预约', ['健身房的团课怎么预约','预约健身房周末团课的体验'], ['健身房私教预约','舞蹈班团课预约','健身房团课教练招聘']],
  ['电子发票进项抵扣', ['进项抵扣如何核验电子发票','电子发票的进项能抵扣吗'], ['电子发票怎么开','纸质发票的进项抵扣','电子发票销项税率调整']],
];
export function evaluatePrecision(makeMatcher) {
  const errors=[];let tp=0,fp=0,fn=0,tn=0;
  for(const [query,positive,negative] of precisionCases){
    const matches=makeMatcher(query);
    for(const [expected,titles] of [[true,positive],[false,negative]])for(const title of titles){
      const actual=matches(title);
      if(actual&&expected)tp++;else if(actual)fp++;else if(expected)fn++;else tn++;
      if(actual!==expected)errors.push({query,title,expected});
    }
  }
  return {tp,fp,fn,tn,errors};
}
