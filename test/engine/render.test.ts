import { describe, expect, it } from "vitest";
import {
	approvedAfterDiscussionBody,
	incompleteBody,
	readReviewMark,
} from "../../src/engine/index.ts";
import { HEAD } from "./fixtures.ts";

describe("incompleteBody", () => {
	it("says why, never approves, and marks the run incomplete", () => {
		const body = incompleteBody({
			head: HEAD,
			blockOn: "blocking",
			reason: "stopped at the 80-turn cap",
			slug: "diffinitely",
		});
		expect(body).toContain("stopped at the 80-turn cap, so I'm not approving");
		expect(body).toContain("`@diffinitely review`");
		expect(readReviewMark(body)).toMatchObject({
			head: HEAD,
			incomplete: true,
		});
	});
});

describe("approvedAfterDiscussionBody", () => {
	it("carries the mark it was given", () => {
		const mark = {
			head: HEAD,
			blockOn: "should-fix",
			incomplete: false,
			generalConcern: false,
			outsideBlocking: 0,
			bareRequest: false,
		} as const;
		const body = approvedAfterDiscussionBody(mark);
		expect(body).toMatch(/^## Review \(strict\): Approved/);
		expect(readReviewMark(body)).toEqual(mark);
	});
});
