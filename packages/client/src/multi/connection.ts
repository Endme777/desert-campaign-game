/** The network the game uses. For now only windows of the same browser can play together. */
import { sameBrowser } from "./network";

export const network = sameBrowser();
