import type {
	Finding,
	RawThread,
	ReviewOutput,
} from "../../src/engine/index.ts";
import { findingMark } from "../../src/engine/index.ts";

export const BOT = "diffinitely[bot]";
export const HEAD = "h".repeat(40);
export const WALK = "app/core/walk.c";

export const DIFF = `diff --git a/${WALK} b/${WALK}
index 1111111..2222222 100644
--- a/${WALK}
+++ b/${WALK}
@@ -10,4 +10,5 @@ float walk_step(walk_t *w, float speed_kph)
 \tfloat err = w->target_kph - speed_kph;
-\tw->i += err;
+\tw->i += err * w->ki;
+\tw->i = clampf(w->i, 0.0f, w->i_max);
 \treturn w->i;
@@ -40,3 +41,3 @@ void walk_reset(walk_t *w)
 {
-\tw->i = 1;
+\tw->i = 0;
 }
diff --git a/old.c b/old.c
deleted file mode 100644
--- a/old.c
+++ /dev/null
@@ -1,2 +0,0 @@
-int a;
-int b;
diff --git a/app/new.h b/app/new.h
new file mode 100644
--- /dev/null
+++ b/app/new.h
@@ -0,0 +1,2 @@
+#pragma once
+int f(void);
`;

export function finding(over: Partial<Finding> = {}): Finding {
	return {
		path: WALK,
		line: 11,
		category: "bug",
		severity: "blocking",
		confidence: "high",
		title: "t",
		body: "b",
		...over,
	};
}

export function output(over: Partial<ReviewOutput> = {}): ReviewOutput {
	return {
		summary: "s",
		agentNotes: "",
		findings: [],
		resolvedThreads: [],
		verdict: "approve",
		verdictReason: "r",
		generalConcern: false,
		...over,
	};
}

export function rawThread(
	id: string,
	rootId: number,
	opts: {
		blocks?: boolean;
		resolved?: boolean;
		author?: string;
		resolvedBy?: string;
	} = {},
): RawThread {
	const author = opts.author ?? "diffinitely";
	const blocks = opts.blocks ?? true;
	const body = `t\n\n${findingMark({ blocks, severity: blocks ? "blocking" : "nit", category: "bug" })}`;
	return {
		id,
		isResolved: opts.resolved ?? false,
		isOutdated: false,
		path: "a.c",
		line: 1,
		resolvedBy: opts.resolved ? { login: opts.resolvedBy ?? author } : null,
		comments: [{ databaseId: rootId, author: { login: author }, body }],
	};
}
