import { smallPicture } from "../server/small-picture.js";

export function GET(request: Request) {
  return smallPicture(request);
}
