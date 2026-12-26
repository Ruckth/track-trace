/** Sample photos and videos for this checkout's own app Worker, sent the way the app sends them. */
import { mediaTargets, type MediaTarget } from "../shared/send-media";
import { ticketImages } from "./ticket/images";

export type SampleUpload = { intentId: string; secret: string; host: string; resumed: boolean; files: MediaTarget[] };
/** The answer goes to a Ticket or message as its `media`. */
export const sendSamples = (upload: SampleUpload, files: File[]) => {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(upload.host)) throw new Error("Sample files stay on this computer");
  const targets = mediaTargets(files, upload.files);
  return ticketImages.send(files.map((file, index) => ({ file, target: targets[index] })), upload);
};
