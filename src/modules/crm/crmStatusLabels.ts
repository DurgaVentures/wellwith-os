export const crmStatusLabels={fresh:'Fresh',interested:'Interested',no_answer_1:'No Answer #1',no_answer_2:'No Answer #2',no_answer_3_plus:'No Answer #3+',busy:'Busy',won:'Won',lost:'Lost',cold:'Cold',unknown:'Unclassified'} as const;
export type CrmStatus=keyof typeof crmStatusLabels;
export function isCrmStatus(v:unknown):v is CrmStatus{return typeof v==='string'&&Object.hasOwn(crmStatusLabels,v);}
