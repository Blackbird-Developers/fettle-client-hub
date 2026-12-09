import { useState } from "react";
import { MessageSquareText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CHAT_MACROS, MACRO_GROUPS, fillMacro } from "@/lib/chatMacros";

/**
 * The "Saved replies" button beside the reply box. Picking one hands the
 * text, with the names filled in, to `onPick`. It never sends anything.
 */
export function MacroPicker({
  firstName,
  myName,
  onPick,
}: {
  firstName: string | null;
  myName: string | null;
  onPick: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" aria-label="Saved replies" title="Saved replies" className="h-11 shrink-0 px-3">
          <MessageSquareText className="h-4 w-4 lg:mr-1.5" />
          <span className="hidden lg:inline">Saved replies</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="w-[min(26rem,calc(100vw-2rem))] p-0">
        <Command
          filter={(value, search) =>
            search
              .toLowerCase()
              .split(/\s+/)
              .filter(Boolean)
              .every((word) => value.toLowerCase().includes(word))
              ? 1
              : 0
          }
        >
          <CommandInput placeholder="Search saved replies…" />
          <CommandList className="max-h-[320px]">
            <CommandEmpty>No saved reply matches.</CommandEmpty>
            {MACRO_GROUPS.map((group) => (
              <CommandGroup key={group} heading={group}>
                {CHAT_MACROS.filter((macro) => macro.group === group).map((macro) => {
                  const text = fillMacro(macro.body, { firstName, myName });
                  return (
                    <CommandItem
                      key={macro.id}
                      value={`${macro.title} ${macro.group} ${macro.body}`}
                      onSelect={() => {
                        onPick(text);
                        setOpen(false);
                      }}
                      className="group flex-col items-start gap-0.5"
                    >
                      <span className="font-medium">{macro.title}</span>
                      <span className="line-clamp-1 w-full text-xs text-muted-foreground group-data-[selected=true]:text-accent-foreground/90">{text}</span>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
