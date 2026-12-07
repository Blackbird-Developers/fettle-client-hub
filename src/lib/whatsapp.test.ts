import { describe, expect, it } from "vitest";
import { WHATSAPP_TEMPLATES, whatsappLink, whatsappMessage, whatsappNumber } from "./whatsapp";

describe("whatsapp", () => {
  it("turns phone numbers into international ones", () => {
    expect(whatsappNumber("0851 234 567")).toBe("353851234567");
    expect(whatsappNumber("+353 85 123 4567")).toBe("353851234567");
    expect(whatsappNumber("00447700900123")).toBe("447700900123");
    expect(whatsappNumber("12345")).toBeNull();
    expect(whatsappNumber(null)).toBeNull();
  });

  it("fills in the client's first name and who's writing", () => {
    expect(whatsappMessage("progression", "sinéad dickson", "Alex")).toBe(
      "Hi Sinéad, Alex here from Fettle! Just checking in to see how you got on with your last therapy session. If you'd like a hand booking your next one, just reply here."
    );
    expect(whatsappMessage("general", null, null)).toBe(
      "Hi there, it's the care team at Fettle! Just checking in to see how you're getting on. Is there anything I can help with?"
    );
  });

  it("builds a wa.me link, or none without a usable number", () => {
    const link = whatsappLink("0851234567", "no_answer", "Oran Mullins", "Alex")!;
    expect(link.startsWith("https://wa.me/353851234567?text=")).toBe(true);
    expect(decodeURIComponent(link.split("text=")[1])).toContain("Hi Oran, Alex here from Fettle! I tried to give you a call");
    expect(whatsappLink("", "no_answer", "Oran", "Alex")).toBeNull();
  });

  it("keeps every template in the same shape, with no em dashes", () => {
    for (const text of Object.values(WHATSAPP_TEMPLATES)) {
      expect(text.startsWith("Hi {name}, {from} from Fettle! ")).toBe(true);
      expect(text).not.toContain("—");
    }
  });
});
