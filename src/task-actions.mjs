export const acquisitionTaskActions=new Set([
 'campaign_search','campaign_collect_comments','post_collect_current','post_collect','post_analyze','customer_accounts',
]);

export const workspaceTaskActions=new Set([
 ...acquisitionTaskActions,'campaign_refine','acquisition_categorize',
 'customer_export','lead_export','browse_export','web_export',
]);
