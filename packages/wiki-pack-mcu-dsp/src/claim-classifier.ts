/**
 * Maps a question to the class of fact it is asking for, which decides which
 * source types may answer it.
 *
 * The classifier is intentionally lexical and conservative. It is not trying to
 * understand the question — it is trying to notice when a question is clearly
 * about an electrical limit or clearly about an API, so the Agent is steered at
 * the authoritative source instead of whichever document happened to rank first.
 * When it cannot tell, it says so, and the Agent searches broadly.
 */

export interface ClaimClassification {
	readonly claimClasses: readonly string[];
	readonly confident: boolean;
}

interface Rule {
	readonly claimClass: string;
	readonly patterns: readonly RegExp[];
}

// Both languages matter: the datasheets are Chinese, the SDK is English.
const RULES: readonly Rule[] = [
	{
		claimClass: "electrical",
		patterns: [
			/\bvoltage\b/i,
			/\bcurrent\b/i,
			/\btemperature\b/i,
			/\belectrical\b/i,
			/电压/,
			/电流/,
			/功耗/,
			/温度/,
			/电气/,
		],
	},
	{
		claimClass: "absolute_maximum",
		patterns: [/absolute\s+maximum/i, /\bmax(imum)?\s+rating/i, /极限/, /最大额定/, /绝对最大/],
	},
	{
		claimClass: "package",
		patterns: [/\bpackage\b/i, /\bpinout\b/i, /\bLQFP\b/i, /\bQFN\b/i, /封装/, /引脚/, /管脚/],
	},
	{
		claimClass: "model_specification",
		patterns: [/\bpart\s*number\b/i, /\bordering\b/i, /\bvariant\b/i, /型号/, /订货/, /选型/],
	},
	{
		claimClass: "register",
		patterns: [/\bregister\b/i, /\bbit\s*field\b/i, /\boffset\b/i, /\bW1C\b/i, /寄存器/, /位域/, /偏移/],
	},
	{
		claimClass: "peripheral_behavior",
		patterns: [
			/\bperipheral\b/i,
			/\btrigger\b/i,
			/\binterrupt\b/i,
			/\bDMA\b/i,
			/\bePWM\b/i,
			/\bADC\b/i,
			/外设/,
			/中断/,
			/触发/,
		],
	},
	{
		claimClass: "hardware_procedure",
		patterns: [/\bsequence\b/i, /\bpower[-\s]?up\b/i, /\breset\b/i, /\bcalibrat/i, /时序/, /上电/, /复位/, /校准/],
	},
	{
		claimClass: "recommended_procedure",
		patterns: [/\brecommend/i, /\bbest\s+practice\b/i, /\bapplication\s+note\b/i, /推荐/, /建议/, /应用笔记/],
	},
	{
		claimClass: "api",
		patterns: [/\bAPI\b/, /\bfunction\b/i, /\bcall\b/i, /\bparameter\s+of\b/i, /函数/, /接口/, /调用/],
	},
	{
		claimClass: "macro",
		patterns: [/\bmacro\b/i, /\b#define\b/, /\benum\b/i, /宏定义/, /枚举/],
	},
	{
		claimClass: "driver_behavior",
		patterns: [/\bdriver\b/i, /\bimplementation\b/i, /\bSDK\b/, /驱动/, /实现/],
	},
	{
		claimClass: "example",
		patterns: [/\bexample\b/i, /\bsample\b/i, /\bdemo\b/i, /\bhow\s+do\s+i\b/i, /例程/, /示例/, /怎么用/, /如何使用/],
	},
];

export function classifyClaim(question: string): ClaimClassification {
	const matched = RULES.filter((rule) => rule.patterns.some((pattern) => pattern.test(question))).map(
		(rule) => rule.claimClass,
	);

	if (matched.length === 0) {
		return { claimClasses: [], confident: false };
	}
	// More than three matches means the question spans too much to steer on.
	return { claimClasses: matched, confident: matched.length <= 3 };
}

/** Pack source types that may answer the classified question, in priority order. */
export function preferredSourceTypes(
	classification: ClaimClassification,
	authorityLookup: (claimClass: string) => readonly { id: string }[],
): string[] {
	const ordered: string[] = [];
	for (const claimClass of classification.claimClasses) {
		for (const sourceType of authorityLookup(claimClass)) {
			if (!ordered.includes(sourceType.id)) {
				ordered.push(sourceType.id);
			}
		}
	}
	return ordered;
}
