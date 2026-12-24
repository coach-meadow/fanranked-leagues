import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "./Sheet";

/** The reader's two marks on the current version: read it, or sign it with a first and last name. */
export function useConstitutionMarks(leagueId: string) {
  const key = `/api/hosted/leagues/${leagueId}/constitution`;
  const qc = useQueryClient();
  const { toast } = useToast();
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [busy, setBusy] = useState(false);
  const ack = async () => { try { await apiRequest("POST", `${key}/ack`, {}); qc.invalidateQueries({ queryKey: [key] }); } catch (e) { toast({ title: "Not marked", description: errMsg(e), variant: "destructive" }); } };
  const signIt = async () => {
    setBusy(true);
    try { await apiRequest("POST", `${key}/sign`, { first, last }); qc.invalidateQueries({ queryKey: [key] }); }
    catch (e) { toast({ title: "Not signed", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return { first, setFirst, last, setLast, busy, ack, signIt };
}
