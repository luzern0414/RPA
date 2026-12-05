// Local starting searches. All results and search measurements come from runs.
export const topicPresets = [
  {
    id:'coffee-site', name:'咖啡店选址', industry:'餐饮',
    goal:'了解咖啡店选址、商圈判断和客流评估的实际问题。',
    queries:['咖啡店选址','咖啡店商圈选址','咖啡店选址客流','咖啡店怎么选址']
  },
  {
    id:'restaurant-shifts', name:'餐饮门店排班', industry:'餐饮',
    goal:'寻找餐饮门店排班、调班和高峰时段用工的实际经验。',
    queries:['餐饮门店排班','餐饮员工排班','餐饮高峰排班','餐饮排班表']
  },
  {
    id:'gym-classes', name:'健身房团课预约', industry:'健身健美',
    goal:'了解健身房的团课预约、候补和课程名额管理。',
    queries:['健身房团课预约','健身房团课怎么约','健身房团课候补','健身房团操约课']
  },
  {
    id:'clothing-stock', name:'服装店进销存', industry:'零售',
    goal:'了解服装店进销存、商品规格库存和补货问题。',
    queries:['服装店进销存','服装店进销存软件','服装店库存盘点','服装店库存补货']
  },
  {
    id:'pet-members', name:'宠物店会员管理', industry:'宠物服务',
    goal:'了解宠物店经营中的会员管理、会员卡核销与储值问题。',
    queries:['宠物店会员管理','宠物店会员卡管理','宠物店会员储值','宠物店会员卡核销']
  },
  {
    id:'warehouse-stocktake', name:'仓库库存盘点', industry:'仓储',
    goal:'了解仓库盘点、库存清点和盘点差异处理。',
    queries:['仓库库存盘点','仓库清点库存','仓库盘点差异','仓库盘点流程']
  },
  {
    id:'property-repairs', name:'物业报修工单', industry:'物业服务',
    goal:'了解业主报修后，物业如何派单、跟进维修进度和处理未结工单。',
    queries:['物业报修工单','物业报修单','物业报修工单流程','物业报修工单派单']
  },
  {
    id:'print-quotes', name:'印刷订单报价', industry:'印刷',
    goal:'了解印刷订单怎样核算成本、比较纸张与工艺并给客户报价。',
    queries:['印刷订单报价','印刷成本核算','印刷报价单','印刷工艺报价']
  },
  {
    id:'hotel-housekeeping', name:'酒店客房保洁', industry:'酒店',
    goal:'了解客房保洁怎样安排人员、交接房态并完成清洁检查。',
    queries:['酒店客房保洁','酒店客房清洁检查','酒店保洁排班','酒店客房保洁流程']
  },
  {
    id:'meeting-room-booking', name:'会议室预约管理', industry:'办公服务',
    goal:'了解共享会议室如何处理重复预约、使用登记和时段变更。',
    queries:['会议室预约管理','会议室预约冲突','会议室预约流程','会议室使用登记']
  },
  {
    id:'bakery-ingredients', name:'烘焙原料损耗', industry:'烘焙',
    goal:'了解烘焙门店如何记录原料损耗、验收入库并核算批次成本。',
    queries:['烘焙原料损耗','烘焙原料盘点','烘焙原料验收流程','烘焙原料成本核算']
  },
  {
    id:'bookshop-stocktake', name:'书店库存盘点', industry:'图书零售',
    goal:'了解书店怎样清点图书、核对账面差异、选择盘点软件并给畅销书补货。',
    queries:['书店库存盘点','书店盘点软件','书店库存差异','书店图书补货']
  },
  {
    id:'florist-delivery', name:'花店订单配送', industry:'鲜花零售',
    goal:'了解花店如何安排同城订单配送、交接订单和核算配送费用。',
    queries:['花店订单配送','花店配送排班','花店配送费用','花店订单交接']
  },
  {
    id:'homestay-linen', name:'民宿布草交接', industry:'民宿',
    goal:'了解民宿送洗、领用和交班时怎样清点布草、核算洗涤费用。',
    queries:['民宿布草交接','民宿布草清点','民宿布草送洗','民宿布草洗涤费用']
  },
  {
    id:'salon-members', name:'美容院会员管理', industry:'美业',
    goal:'了解美容院怎样管理会员档案、核销会员卡和登记储值。',
    queries:['美容院会员管理','美容院会员卡管理','美容院会员储值','美容院会员卡核销']
  },
  {
    id:'salon-booking-conflicts', name:'美容院预约冲突', industry:'美业',
    goal:'了解美容院怎样处理顾客预约撞期、改期和取消，并据此安排技师班次。',
    queries:['美容院预约冲突','美容院预约改期','美容院预约排班','美容院预约取消']
  },
  {
    id:'miniapp-customization', name:'小程序定制开发', industry:'软件服务',
    goal:'了解企业的微信小程序定制需求、开发报价和交付流程。',
    queries:['小程序定制开发','小程序找人开发','小程序定制开发费用','小程序定制开发流程']
  },
  {
    id:'store-booking-miniapp', name:'门店预约小程序', industry:'门店服务',
    goal:'了解门店怎样用小程序开放预约时段、提醒顾客并在到店时核销。',
    queries:['门店预约小程序','门店小程序预约时段','门店小程序预约提醒','门店小程序预约核销']
  },
  {
    id:'startup-technical-partner', name:'创业公司技术合伙人', industry:'软件服务',
    goal:'了解创业团队怎样寻找负责研发的合伙人，以及共同开发软件和分配股权的实际问题。',
    queries:['创业公司技术合伙人','技术合伙人招募','找技术合伙人做软件','技术合伙人股权']
  }
];

const label = value => String(value||'').normalize('NFKC').trim().toLowerCase();

export function findPresetCampaign(campaigns,preset) {
  return campaigns.find(campaign=>campaign.presetId===preset.id||
    label(campaign.name)===label(preset.name)&&label(campaign.industry)===label(preset.industry));
}

export function availableTopicPresets(campaigns) {
  return topicPresets.map(({queries,...preset})=>({
    ...preset,queryCount:queries.length,existingId:findPresetCampaign(campaigns,preset)?.id||null
  }));
}
