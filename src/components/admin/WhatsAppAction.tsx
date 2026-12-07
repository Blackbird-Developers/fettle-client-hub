import { MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useAuth } from "@/contexts/AuthContext";
import { type WhatsAppContext, whatsappLink } from "@/lib/whatsapp";

interface WhatsAppProps {
  phone: string | null | undefined;
  customerName: string | null | undefined;
  context: WhatsAppContext;
}

/** The signed-in staff member's first name, or null (the message then signs off as the care team). */
function useStaffFirstName(): string | null {
  // Some screens and tests render the admin pages without the auth provider.
  // useAuth calls useContext first either way, so catching keeps hooks in order.
  try {
    return useAuth().profile?.first_name ?? null;
  } catch {
    return null;
  }
}

function useWhatsAppLink({ phone, customerName, context }: WhatsAppProps): string | null {
  return whatsappLink(phone, context, customerName, useStaffFirstName());
}

/** "Send WhatsApp message" in a row's action menu; disabled without a usable number. */
export function WhatsAppMenuItem(props: WhatsAppProps) {
  const href = useWhatsAppLink(props);
  if (!href) {
    return (
      <DropdownMenuItem className="gap-2" disabled>
        <MessageCircle className="h-4 w-4" />
        <span className="flex-1">Send WhatsApp message</span>
        <span className="text-xs">No mobile number</span>
      </DropdownMenuItem>
    );
  }
  return (
    <DropdownMenuItem className="gap-2" asChild>
      <a href={href} target="_blank" rel="noopener noreferrer">
        <MessageCircle className="h-4 w-4" />
        Send WhatsApp message
      </a>
    </DropdownMenuItem>
  );
}

/** The same as a button, for task cards. Hidden without a usable number. */
export function WhatsAppButton(props: WhatsAppProps) {
  const href = useWhatsAppLink(props);
  if (!href) return null;
  return (
    <Button size="sm" variant="outline" asChild>
      <a href={href} target="_blank" rel="noopener noreferrer">
        <MessageCircle className="mr-1.5 h-4 w-4" aria-hidden />
        WhatsApp
      </a>
    </Button>
  );
}
