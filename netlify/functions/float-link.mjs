import { getStore } from "@netlify/blobs";
import { relay } from "../../float-relay.mjs";
export default (req) => relay(req, process.env.FLOAT_LINK_SHA256, () =>
  getStore({ name: "float-handoff-v1", consistency: "strong" }));
