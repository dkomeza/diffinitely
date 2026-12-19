/** Webhook events to jobs. Pure: the caller checks access and enqueues. */

export {
	type Actor,
	asksForReview,
	type Job,
	mayAct,
	type Permission,
	type Repo,
	type Route,
	routeEvent,
} from "./route.ts";
