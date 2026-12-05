import {categoryOptions,validateCategoryEvidence} from './acquisition-categories.mjs';
import {digest} from './policy.mjs';

export const commentTypes=Object.freeze([
 ...categoryOptions.leads.filter(label=>label!=='其他意向'),
 '合作交流','使用反馈','经验交流','同行推广','非意向互动','其他评论'
]);

export function clearNonLead(text){
 if(typeof text!=='string'||!text.trim())return null;
 const plain=text.replace(/\[(?:赞|点赞|赞同|强|爱心|比心|鼓掌|大笑|笑哭|捂脸|偷笑|害羞|抱拳|玫瑰|微笑)R?\]/giu,'').replace(/[\p{P}\p{S}\p{M}\s\u200d]/gu,'');
 if(/^(?:你好|您好|老板好|老板你好|老板您好|大家好)[呀啊哦]?$/u.test(plain))return '无关';
 if(/^(?:点赞|点个赞|赞同|赞|好棒|真棒|太棒了|太好了|好看|好用|厉害了?|好|支持|加油|学到了|收藏了?|打卡|路过|谢谢|不错|蹲|要|[16]+)*$/u.test(plain))return '无关';
 if(/^(?:怎么|怎样|如何|能么)做(?:的)?$/u.test(plain))return '无关';
 if(/^(?:已|已经|刚)?(?:私信|私聊|私|思)(?:你|您)(?:了|啦)?$/u.test(plain))return '无关';
 const service=/软件|小程序|开发|系统|saas/i;
 const seller=/^(?:我(?:们|司|这边)?|本公司)(?:是做|是开发|专做|专门做|专业做|承接|主营|提供)[^，。！？；、\n]{0,12}(?:软件|小程序|开发|系统|saas)|^(?:专业|长期)?承接.{0,12}(?:开发|定制)|欢迎咨询|有需要(?:的)?(?:可以)?(?:联系|私聊|找我)/i;
 const buyer=/[?？]|(?:吗|嘛|么)[。！!\s]*$|(?:想|需要)(?:找|购|买|换|定制|做)|求推荐|请问|有没有|找人开发|需要采购/;
 const storeDirection=/(?:店铺里有客服|左下角联系(?:我们|项目经理|店铺客服))/u;
 if(storeDirection.test(text)&&!buyer.test(text))return '同行推广';
 return service.test(text)&&seller.test(text)&&!buyer.test(text)?'同行推广':null;
}

const specificTypes=[
 ['售后咨询',/退款|退货|退换|售后|报修/u],
 ['价格咨询',/多少钱|怎么收费|什么价|价格多少|费用多少|多少米|有报价吗|给个报价|询价|怎样计费|如何计费/u],
 ['预约试用',/试用|申请体验|预约.{0,8}(?:演示|体验)|开个演示/u],
 ['定制开发',/找(?:人|团队|开发者)开发|(?:希望|想|计划|准备|求).{0,8}(?:定制|找开发团队)|想做.{0,8}小程序/u],
 ['购买下单',/下单|付款链接|购买入口|确认采购|决定购买/u],
 ['选型比较',/哪(?:款|家|个)更|哪个好|选哪|求推荐|(?:方案|版本|软件|系统).{0,6}(?:对比|区别)/u],
 ['合作交流',/合伙人|一起合作|合作伙伴|想合作|招募合伙/u],
 ['使用反馈',/(?:用过|用了|试过|体验过).{0,12}(?:方便|好用|太慢|卡顿|有问题|不错|不好用)|更新后.{0,12}(?:顺手|卡顿|不稳定)/u],
 ['经验交流',/分享.{0,10}经验|踩坑经验|互相交流|一起交流|我的做法/u],
 ['了解产品',/什么功能|哪些功能|是什么产品|能介绍一下|基础介绍/u],
 ['非意向互动',/^(?:谢谢|感谢)(?:你的)?(?:分享|建议)?[！!。\s]*$/u]
];

export function recognizeCommentType(source,{intent,item,model,allowOther=false,contextual=false}={}){
 if(typeof source!=='string')return null;
 const text=source.trim();
 if(!text)return null;
 const local=(label,evidence=text.slice(0,80))=>({label,evidence,model:'本地规则'});
 const clear=contextual?null:clearNonLead(text);
 if(intent==='同行推广'||clear==='同行推广')return local('同行推广');
 if(clear==='无关')return local('非意向互动');
 const ownText=text.replace(/“[^”]*”|‘[^’]*’|「[^」]*」|"[^"\n]*"/gu,' ');
 for(const [label,pattern] of specificTypes){
  const quote=pattern.exec(ownText)?.[0];
  if(!quote)continue;
  if(label==='购买下单'&&!validateCategoryEvidence('leads',{label,quote},text,'本地规则'))continue;
  return local(label,quote);
 }
 const label=item?.type;
 const quote=typeof item?.typeQuote==='string'?item.typeQuote.trim():typeof item?.quote==='string'?item.quote.trim():item?.whole===true&&text.length<=80?text:'';
 if(commentTypes.includes(label)&&quote&&quote.length<=160&&text.includes(quote)&&/[\p{L}\p{N}]/u.test(quote)){
  if(!categoryOptions.leads.includes(label))return {label,evidence:quote,model};
  const verified=validateCategoryEvidence('leads',{label,quote},text,model);
  if(verified)return verified;
 }
 const question=/请问|想了解|想咨询|是否支持|支不支持|能不能|能否|怎么操作|怎么解决|如何解决/u.exec(ownText)?.[0];
 if(question)return local('方案咨询',question);
 if(intent==='无关')return local('非意向互动');
 return allowOther?local('其他评论'):null;
}

export function storedCommentType(comment,fingerprint){
 const assessment=comment.typeAssessment;
 if(!assessment||!commentTypes.includes(assessment.label)||typeof assessment.evidence!=='string'||!assessment.evidence||
    typeof comment.text!=='string'||!comment.text.includes(assessment.evidence))return null;
 return assessment.fingerprint===(fingerprint??digest([comment.id,comment.text]))?assessment.label:null;
}
