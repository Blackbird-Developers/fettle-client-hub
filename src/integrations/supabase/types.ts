export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      admin_activity: {
        Row: {
          action: string
          actor_email: string | null
          actor_id: string | null
          created_at: string
          customer_key: string | null
          customer_name: string | null
          details: Json
          id: string
          source_ref: string | null
          task_id: string | null
          tx_id: number
        }
        Insert: {
          action: string
          actor_email?: string | null
          actor_id?: string | null
          created_at?: string
          customer_key?: string | null
          customer_name?: string | null
          details?: Json
          id?: string
          source_ref?: string | null
          task_id?: string | null
          tx_id?: number
        }
        Update: {
          action?: string
          actor_email?: string | null
          actor_id?: string | null
          created_at?: string
          customer_key?: string | null
          customer_name?: string | null
          details?: Json
          id?: string
          source_ref?: string | null
          task_id?: string | null
          tx_id?: number
        }
        Relationships: []
      }
      admin_notifications: {
        Row: {
          body: string | null
          client_email: string | null
          client_name: string | null
          created_at: string
          dedupe_key: string | null
          details: Json
          id: string
          kind: string
          read_at: string | null
          read_by_email: string | null
          title: string
          user_id: string | null
        }
        Insert: {
          body?: string | null
          client_email?: string | null
          client_name?: string | null
          created_at?: string
          dedupe_key?: string | null
          details?: Json
          id?: string
          kind: string
          read_at?: string | null
          read_by_email?: string | null
          title: string
          user_id?: string | null
        }
        Update: {
          body?: string | null
          client_email?: string | null
          client_name?: string | null
          created_at?: string
          dedupe_key?: string | null
          details?: Json
          id?: string
          kind?: string
          read_at?: string | null
          read_by_email?: string | null
          title?: string
          user_id?: string | null
        }
        Relationships: []
      }
      chat_conversations: {
        Row: {
          admin_unread_count: number
          assigned_to: string | null
          assigned_to_email: string | null
          closed_at: string | null
          closed_by_email: string | null
          created_at: string
          id: string
          last_message_at: string
          last_message_preview: string | null
          last_message_sender: string | null
          page_title: string | null
          page_url: string | null
          realtime_topic: string
          referrer: string | null
          started_offline: boolean
          status: string
          updated_at: string
          user_agent: string | null
          visitor_email: string | null
          visitor_last_read_at: string | null
          visitor_name: string | null
          visitor_notified_at: string | null
          visitor_phone: string | null
          visitor_type: string | null
          visitor_has_account: boolean
        }
        Insert: {
          admin_unread_count?: number
          assigned_to?: string | null
          assigned_to_email?: string | null
          closed_at?: string | null
          closed_by_email?: string | null
          created_at?: string
          id?: string
          last_message_at?: string
          last_message_preview?: string | null
          last_message_sender?: string | null
          page_title?: string | null
          page_url?: string | null
          realtime_topic: string
          referrer?: string | null
          started_offline?: boolean
          status?: string
          updated_at?: string
          user_agent?: string | null
          visitor_email?: string | null
          visitor_last_read_at?: string | null
          visitor_name?: string | null
          visitor_notified_at?: string | null
          visitor_phone?: string | null
          visitor_type?: string | null
          visitor_has_account?: boolean
        }
        Update: {
          admin_unread_count?: number
          assigned_to?: string | null
          assigned_to_email?: string | null
          closed_at?: string | null
          closed_by_email?: string | null
          created_at?: string
          id?: string
          last_message_at?: string
          last_message_preview?: string | null
          last_message_sender?: string | null
          page_title?: string | null
          page_url?: string | null
          realtime_topic?: string
          referrer?: string | null
          started_offline?: boolean
          status?: string
          updated_at?: string
          user_agent?: string | null
          visitor_email?: string | null
          visitor_last_read_at?: string | null
          visitor_name?: string | null
          visitor_notified_at?: string | null
          visitor_phone?: string | null
          visitor_type?: string | null
          visitor_has_account?: boolean
        }
        Relationships: []
      }
      chat_messages: {
        Row: {
          body: string
          client_id: string | null
          conversation_id: string
          created_at: string
          id: string
          sender: string
          sender_name: string | null
          sender_user_id: string | null
        }
        Insert: {
          body: string
          client_id?: string | null
          conversation_id: string
          created_at?: string
          id?: string
          sender?: string
          sender_name?: string | null
          sender_user_id?: string | null
        }
        Update: {
          body?: string
          client_id?: string | null
          conversation_id?: string
          created_at?: string
          id?: string
          sender?: string
          sender_name?: string | null
          sender_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "chat_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "chat_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_contact_attempts: {
        Row: {
          attempt_number: number | null
          customer_phone: string | null
          method: string | null
          note: string | null
          sequence_id: string | null
          source: string | null
          created_at: string
          created_by: string | null
          created_by_email: string | null
          customer_key: string
          customer_name: string | null
          id: string
          outcome: string
          reason_other: string | null
          reasons: string[] | null
        }
        Insert: {
          attempt_number?: number | null
          customer_phone?: string | null
          method?: string | null
          note?: string | null
          sequence_id?: string | null
          source?: string | null
          created_at?: string
          created_by?: string | null
          created_by_email?: string | null
          customer_key: string
          customer_name?: string | null
          id?: string
          outcome: string
          reason_other?: string | null
          reasons?: string[] | null
        }
        Update: {
          attempt_number?: number | null
          customer_phone?: string | null
          method?: string | null
          note?: string | null
          sequence_id?: string | null
          source?: string | null
          created_at?: string
          created_by?: string | null
          created_by_email?: string | null
          customer_key?: string
          customer_name?: string | null
          id?: string
          outcome?: string
          reason_other?: string | null
          reasons?: string[] | null
        }
        Relationships: []
      }
      customer_followups: {
        Row: {
          attempt_count: number
          contacted: boolean
          contacted_at: string | null
          contacted_by: string | null
          contacted_by_email: string | null
          customer_key: string
          customer_name: string | null
          follow_up_due: string | null
          last_attempt_at: string | null
          last_reached_at: string | null
          not_continuing_other: string | null
          not_continuing_reasons: string[] | null
          note: string | null
          note_updated_at: string | null
          note_updated_by: string | null
          note_updated_by_email: string | null
          outcome: string | null
          outcome_at: string | null
          outcome_by: string | null
          outcome_by_email: string | null
          updated_at: string
        }
        Insert: {
          attempt_count?: number
          contacted?: boolean
          contacted_at?: string | null
          contacted_by?: string | null
          contacted_by_email?: string | null
          customer_key: string
          customer_name?: string | null
          follow_up_due?: string | null
          last_attempt_at?: string | null
          last_reached_at?: string | null
          not_continuing_other?: string | null
          not_continuing_reasons?: string[] | null
          note?: string | null
          note_updated_at?: string | null
          note_updated_by?: string | null
          note_updated_by_email?: string | null
          outcome?: string | null
          outcome_at?: string | null
          outcome_by?: string | null
          outcome_by_email?: string | null
          updated_at?: string
        }
        Update: {
          attempt_count?: number
          contacted?: boolean
          contacted_at?: string | null
          contacted_by?: string | null
          contacted_by_email?: string | null
          customer_key?: string
          customer_name?: string | null
          follow_up_due?: string | null
          last_attempt_at?: string | null
          last_reached_at?: string | null
          not_continuing_other?: string | null
          not_continuing_reasons?: string[] | null
          note?: string | null
          note_updated_at?: string | null
          note_updated_by?: string | null
          note_updated_by_email?: string | null
          outcome?: string | null
          outcome_at?: string | null
          outcome_by?: string | null
          outcome_by_email?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      email_delivery_checks: {
        Row: {
          alerted: boolean
          checks: Json
          id: string
          ran_at: string
          status: string
          trigger: string
          window_from: string
          window_to: string
        }
        Insert: {
          alerted?: boolean
          checks: Json
          id?: string
          ran_at?: string
          status: string
          trigger: string
          window_from: string
          window_to: string
        }
        Update: {
          alerted?: boolean
          checks?: Json
          id?: string
          ran_at?: string
          status?: string
          trigger?: string
          window_from?: string
          window_to?: string
        }
        Relationships: []
      }
      email_sends: {
        Row: {
          bounced_at: string | null
          campaign: string
          click_count: number
          complained_at: string | null
          created_at: string
          customer_key: string
          customer_name: string | null
          delivered_at: string | null
          email: string
          first_clicked_at: string | null
          id: string
          opened_at: string | null
          resend_message_id: string | null
          sent_at: string | null
          signed_up_at: string | null
          status: string
        }
        Insert: {
          bounced_at?: string | null
          campaign: string
          click_count?: number
          complained_at?: string | null
          created_at?: string
          customer_key: string
          customer_name?: string | null
          delivered_at?: string | null
          email: string
          first_clicked_at?: string | null
          id?: string
          opened_at?: string | null
          resend_message_id?: string | null
          sent_at?: string | null
          signed_up_at?: string | null
          status?: string
        }
        Update: {
          bounced_at?: string | null
          campaign?: string
          click_count?: number
          complained_at?: string | null
          created_at?: string
          customer_key?: string
          customer_name?: string | null
          delivered_at?: string | null
          email?: string
          first_clicked_at?: string | null
          id?: string
          opened_at?: string | null
          resend_message_id?: string | null
          sent_at?: string | null
          signed_up_at?: string | null
          status?: string
        }
        Relationships: []
      }
      email_suppressions: {
        Row: {
          created_at: string
          email: string
          reason: string
        }
        Insert: {
          created_at?: string
          email: string
          reason: string
        }
        Update: {
          created_at?: string
          email?: string
          reason?: string
        }
        Relationships: []
      }
      help_article_feedback: {
        Row: {
          article_slug: string
          comment: string | null
          created_at: string
          helpful: boolean
          id: string
          session_id: string | null
          user_id: string | null
        }
        Insert: {
          article_slug: string
          comment?: string | null
          created_at?: string
          helpful: boolean
          id?: string
          session_id?: string | null
          user_id?: string | null
        }
        Update: {
          article_slug?: string
          comment?: string | null
          created_at?: string
          helpful?: boolean
          id?: string
          session_id?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      client_insurance: {
        Row: {
          created_at: string
          insurer: string
          insurer_other: string | null
          main_policy_holder: boolean | null
          plan_listed: boolean
          plan_name: string | null
          renewal_month: number | null
          source: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          insurer: string
          insurer_other?: string | null
          main_policy_holder?: boolean | null
          plan_listed?: boolean
          plan_name?: string | null
          renewal_month?: number | null
          source?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          insurer?: string
          insurer_other?: string | null
          main_policy_holder?: boolean | null
          plan_listed?: boolean
          plan_name?: string | null
          renewal_month?: number | null
          source?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      session_attendance: {
        Row: {
          acuity_kept_label: string | null
          acuity_sync: string | null
          appointment_id: number
          calendar_id: number
          marked_at: string
          marked_by: string | null
          status: string
        }
        Insert: {
          acuity_kept_label?: string | null
          acuity_sync?: string | null
          appointment_id: number
          calendar_id: number
          marked_at?: string
          marked_by?: string | null
          status: string
        }
        Update: {
          acuity_kept_label?: string | null
          acuity_sync?: string | null
          appointment_id?: number
          calendar_id?: number
          marked_at?: string
          marked_by?: string | null
          status?: string
        }
        Relationships: []
      }
      session_comments: {
        Row: {
          appointment_id: number
          author_id: string | null
          body: string
          calendar_id: number
          created_at: string
          customer_key: string
          id: string
          session_start: string | null
        }
        Insert: {
          appointment_id: number
          author_id?: string | null
          body: string
          calendar_id: number
          created_at?: string
          customer_key: string
          id?: string
          session_start?: string | null
        }
        Update: {
          appointment_id?: number
          author_id?: string | null
          body?: string
          calendar_id?: number
          created_at?: string
          customer_key?: string
          id?: string
          session_start?: string | null
        }
        Relationships: []
      }
      therapist_accounts: {
        Row: {
          calendar_id: number
          calendar_name: string | null
          created_at: string
          created_by: string | null
          user_id: string
        }
        Insert: {
          calendar_id: number
          calendar_name?: string | null
          created_at?: string
          created_by?: string | null
          user_id: string
        }
        Update: {
          calendar_id?: number
          calendar_name?: string | null
          created_at?: string
          created_by?: string | null
          user_id?: string
        }
        Relationships: []
      }
      therapist_pay: {
        Row: {
          calendar_id: number
          pay_per_session: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          calendar_id: number
          pay_per_session: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          calendar_id?: number
          pay_per_session?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      hub_email_sends: {
        Row: {
          bounced_at: string | null
          click_count: number
          complained_at: string | null
          created_at: string
          delivered_at: string | null
          email_type: string
          error: string | null
          first_clicked_at: string | null
          id: string
          opened_at: string | null
          recipient_count: number
          recipient_hash: string | null
          resend_id: string | null
          sent_at: string
          source: string
          status: string
        }
        Insert: {
          bounced_at?: string | null
          click_count?: number
          complained_at?: string | null
          created_at?: string
          delivered_at?: string | null
          email_type: string
          error?: string | null
          first_clicked_at?: string | null
          id?: string
          opened_at?: string | null
          recipient_count?: number
          recipient_hash?: string | null
          resend_id?: string | null
          sent_at?: string
          source?: string
          status?: string
        }
        Update: {
          bounced_at?: string | null
          click_count?: number
          complained_at?: string | null
          created_at?: string
          delivered_at?: string | null
          email_type?: string
          error?: string | null
          first_clicked_at?: string | null
          id?: string
          opened_at?: string | null
          recipient_count?: number
          recipient_hash?: string | null
          resend_id?: string | null
          sent_at?: string
          source?: string
          status?: string
        }
        Relationships: []
      }
      hub_feedback: {
        Row: {
          category: string
          created_at: string
          id: string
          message: string
          page: string | null
          rating: number | null
          sender_email: string | null
          sender_name: string | null
          status: string
          status_updated_at: string | null
          status_updated_by_email: string | null
          user_id: string
        }
        Insert: {
          category: string
          created_at?: string
          id?: string
          message: string
          page?: string | null
          rating?: number | null
          sender_email?: string | null
          sender_name?: string | null
          status?: string
          status_updated_at?: string | null
          status_updated_by_email?: string | null
          user_id?: string
        }
        Update: {
          category?: string
          created_at?: string
          id?: string
          message?: string
          page?: string | null
          rating?: number | null
          sender_email?: string | null
          sender_name?: string | null
          status?: string
          status_updated_at?: string | null
          status_updated_by_email?: string | null
          user_id?: string
        }
        Relationships: []
      }
      no_answer_sequences: {
        Row: {
          attempts_done: number
          closed_at: string | null
          closed_by: string | null
          closed_by_email: string | null
          closed_reason: string | null
          customer_key: string
          customer_name: string | null
          customer_phone: string | null
          id: string
          last_attempt_at: string | null
          last_attempt_by_email: string | null
          last_method: string | null
          next_due_on: string | null
          source: string
          started_at: string
          started_by_email: string | null
          status: string
        }
        Insert: {
          attempts_done?: number
          closed_at?: string | null
          closed_by?: string | null
          closed_by_email?: string | null
          closed_reason?: string | null
          customer_key: string
          customer_name?: string | null
          customer_phone?: string | null
          id?: string
          last_attempt_at?: string | null
          last_attempt_by_email?: string | null
          last_method?: string | null
          next_due_on?: string | null
          source?: string
          started_at?: string
          started_by_email?: string | null
          status?: string
        }
        Update: {
          attempts_done?: number
          closed_at?: string | null
          closed_by?: string | null
          closed_by_email?: string | null
          closed_reason?: string | null
          customer_key?: string
          customer_name?: string | null
          customer_phone?: string | null
          id?: string
          last_attempt_at?: string | null
          last_attempt_by_email?: string | null
          last_method?: string | null
          next_due_on?: string | null
          source?: string
          started_at?: string
          started_by_email?: string | null
          status?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          created_at: string
          email: string
          first_name: string | null
          id: string
          last_name: string | null
          timezone: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          email: string
          first_name?: string | null
          id?: string
          last_name?: string | null
          timezone?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          email?: string
          first_name?: string | null
          id?: string
          last_name?: string | null
          timezone?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      sales_tasks: {
        Row: {
          carried_over_count: number
          closed_by_contact: string | null
          closed_reason: string | null
          completed_at: string | null
          completed_by: string | null
          completed_by_email: string | null
          completion_outcome: string | null
          contacted_by_email: boolean
          contacted_by_whatsapp: boolean
          created_at: string
          created_on: string
          customer_email: string | null
          customer_key: string
          customer_name: string | null
          customer_phone: string | null
          dedupe_key: string
          due_on: string
          id: string
          kind: string
          last_carried_on: string | null
          lead_status: string | null
          next_action: string | null
          original_due_on: string
          owner: string | null
          priority: string
          priority_at_completion: string | null
          priority_at_creation: string
          priority_reasons: Json
          reason: string
          reopened_at: string | null
          score: number
          score_at_completion: number | null
          score_at_creation: number
          seconds_to_complete: number | null
          service_type: string | null
          status: string
          trigger_at: string
          updated_at: string
        }
        Insert: {
          carried_over_count?: number
          closed_by_contact?: string | null
          closed_reason?: string | null
          completed_at?: string | null
          completed_by?: string | null
          completed_by_email?: string | null
          completion_outcome?: string | null
          contacted_by_email?: boolean
          contacted_by_whatsapp?: boolean
          created_at?: string
          created_on?: string
          customer_email?: string | null
          customer_key?: string
          customer_name?: string | null
          customer_phone?: string | null
          dedupe_key?: string
          due_on?: string
          id?: string
          kind?: string
          last_carried_on?: string | null
          lead_status?: string | null
          next_action?: string | null
          original_due_on?: string
          owner?: string | null
          priority?: string
          priority_at_completion?: string | null
          priority_at_creation?: string
          priority_reasons?: Json
          reason?: string
          reopened_at?: string | null
          score?: number
          score_at_completion?: number | null
          score_at_creation?: number
          seconds_to_complete?: number | null
          service_type?: string | null
          status?: string
          trigger_at?: string
          updated_at?: string
        }
        Update: {
          carried_over_count?: number
          closed_by_contact?: string | null
          closed_reason?: string | null
          completed_at?: string | null
          completed_by?: string | null
          completed_by_email?: string | null
          completion_outcome?: string | null
          contacted_by_email?: boolean
          contacted_by_whatsapp?: boolean
          created_at?: string
          created_on?: string
          customer_email?: string | null
          customer_key?: string
          customer_name?: string | null
          customer_phone?: string | null
          dedupe_key?: string
          due_on?: string
          id?: string
          kind?: string
          last_carried_on?: string | null
          lead_status?: string | null
          next_action?: string | null
          original_due_on?: string
          owner?: string | null
          priority?: string
          priority_at_completion?: string | null
          priority_at_creation?: string
          priority_reasons?: Json
          reason?: string
          reopened_at?: string | null
          score?: number
          score_at_completion?: number | null
          score_at_creation?: number
          seconds_to_complete?: number | null
          service_type?: string | null
          status?: string
          trigger_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      sales_task_events: {
        Row: {
          created_at: string
          created_by: string | null
          created_by_email: string | null
          details: Json
          event: string
          id: string
          task_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          created_by_email?: string | null
          details?: Json
          event?: string
          id?: string
          task_id?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          created_by_email?: string | null
          details?: Json
          event?: string
          id?: string
          task_id?: string
        }
        Relationships: []
      }
      sales_task_runs: {
        Row: {
          error: string | null
          finished_at: string | null
          run_on: string
          runs_today: number
          started_at: string
          status: string
          summary: Json | null
          triggered_by: string | null
        }
        Insert: {
          error?: string | null
          finished_at?: string | null
          run_on?: string
          runs_today?: number
          started_at?: string
          status?: string
          summary?: Json | null
          triggered_by?: string | null
        }
        Update: {
          error?: string | null
          finished_at?: string | null
          run_on?: string
          runs_today?: number
          started_at?: string
          status?: string
          summary?: Json | null
          triggered_by?: string | null
        }
        Relationships: []
      }
      user_achievements: {
        Row: {
          achieved_at: string
          achievement_id: string
          created_at: string
          id: string
          user_id: string
        }
        Insert: {
          achieved_at?: string
          achievement_id: string
          created_at?: string
          id?: string
          user_id: string
        }
        Update: {
          achieved_at?: string
          achievement_id?: string
          created_at?: string
          id?: string
          user_id?: string
        }
        Relationships: []
      }
      user_activities: {
        Row: {
          activity_type: Database["public"]["Enums"]["activity_type"]
          created_at: string
          description: string | null
          id: string
          metadata: Json | null
          title: string
          user_id: string
        }
        Insert: {
          activity_type: Database["public"]["Enums"]["activity_type"]
          created_at?: string
          description?: string | null
          id?: string
          metadata?: Json | null
          title: string
          user_id: string
        }
        Update: {
          activity_type?: Database["public"]["Enums"]["activity_type"]
          created_at?: string
          description?: string | null
          id?: string
          metadata?: Json | null
          title?: string
          user_id?: string
        }
        Relationships: []
      }
      user_consent: {
        Row: {
          consent_type: string
          consented: boolean
          consented_at: string | null
          created_at: string
          id: string
          ip_address: string | null
          updated_at: string
          user_agent: string | null
          user_id: string
        }
        Insert: {
          consent_type: string
          consented?: boolean
          consented_at?: string | null
          created_at?: string
          id?: string
          ip_address?: string | null
          updated_at?: string
          user_agent?: string | null
          user_id: string
        }
        Update: {
          consent_type?: string
          consented?: boolean
          consented_at?: string | null
          created_at?: string
          id?: string
          ip_address?: string | null
          updated_at?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: []
      }
      user_packages: {
        Row: {
          amount_paid: number
          created_at: string
          expires_at: string | null
          id: string
          package_id: string
          package_name: string
          purchased_at: string
          remaining_sessions: number
          stripe_session_id: string | null
          total_sessions: number
          updated_at: string
          user_id: string
        }
        Insert: {
          amount_paid: number
          created_at?: string
          expires_at?: string | null
          id?: string
          package_id: string
          package_name: string
          purchased_at?: string
          remaining_sessions: number
          stripe_session_id?: string | null
          total_sessions: number
          updated_at?: string
          user_id: string
        }
        Update: {
          amount_paid?: number
          created_at?: string
          expires_at?: string | null
          id?: string
          package_id?: string
          package_name?: string
          purchased_at?: string
          remaining_sessions?: number
          stripe_session_id?: string | null
          total_sessions?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          role: string
          user_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          role?: string
          user_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          role?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      admin_therapist_pay: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      admin_client_insurance: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      admin_activity_actors: {
        Args: Record<PropertyKey, never>
        Returns: { actor_email: string }[]
      }
      admin_hub_email_stats: {
        Args: { p_from: string; p_to: string }
        Returns: {
          email_type: string
          sent: number
          failed: number
          delivered: number
          opened: number
          clicked: number
          bounced: number
          complained: number
          recipients: number
          imported: number
          last_sent: string | null
        }[]
      }
      admin_hub_email_impact: {
        Args: { p_from: string; p_to: string }
        Returns: {
          email_type: string
          unit: string
          window_days: number | null
          counted: number
          done: number
          waiting: number
          unmatched: number
          data_as_of: string | null
        }[]
      }
      admin_hub_email_coverage: {
        Args: Record<PropertyKey, never>
        Returns: {
          hub_since: string | null
          live_since: string | null
          imported: number
          portal_since: string | null
        }[]
      }
      admin_activity_summary: {
        Args: { p_from: string; p_to: string }
        Returns: {
          actor_email: string
          total: number
          tasks_completed: number
          outcomes_logged: number
          notes_edited: number
          last_active: string
        }[]
      }
      admin_therapist_review_client: {
        Args: { p_review_id: string }
        Returns: {
          client_name: string | null
          client_email: string | null
          session_at: string | null
        }[]
      }
      admin_therapist_reviews: {
        Args: never
        Returns: {
          id: string
          therapist_name: string
          rating: number
          comment: string | null
          public_consent: boolean
          created_at: string
          updated_at: string | null
          status: string
          status_updated_at: string | null
          status_updated_by_email: string | null
        }[]
      }
      close_no_answer_sequence: {
        Args: { p_reason: string; p_sequence_id: string }
        Returns: Database["public"]["Tables"]["no_answer_sequences"]["Row"]
      }
      complete_sales_task: {
        Args: {
          p_emailed?: boolean
          p_outcome?: string
          p_task_id: string
          p_whatsapped?: boolean
        }
        Returns: Database["public"]["Tables"]["sales_tasks"]["Row"]
      }
      get_user_roles: {
        Args: never
        Returns: { role: string }[]
      }
      has_role: {
        Args: { check_role: string }
        Returns: boolean
      }
      mark_customer_contacted: {
        Args: { p_customer_key: string; p_customer_name?: string }
        Returns: Database["public"]["Tables"]["customer_followups"]["Row"]
      }
      record_oauth_signup: {
        Args: { p_consent: Json; p_referral_code?: string | null }
        Returns: undefined
      }
      restart_no_answer_sequence: {
        Args: { p_customer_key: string; p_customer_name: string; p_customer_phone: string }
        Returns: Database["public"]["Tables"]["no_answer_sequences"]["Row"]
      }
      reopen_sales_task: {
        Args: { p_task_id: string }
        Returns: Database["public"]["Tables"]["sales_tasks"]["Row"]
      }
      set_sales_task_due: {
        Args: { p_due_on: string; p_task_id: string }
        Returns: Database["public"]["Tables"]["sales_tasks"]["Row"]
      }
      set_therapist_review_status: {
        Args: { p_review_id: string; p_status: string }
        Returns: undefined
      }
      trigger_monthly_credit_summary: { Args: never; Returns: undefined }
      update_sales_task_note: {
        Args: { p_note: string; p_task_id: string }
        Returns: Database["public"]["Tables"]["customer_followups"]["Row"]
      }
    }
    Enums: {
      activity_type:
        | "session_booked"
        | "session_completed"
        | "session_cancelled"
        | "profile_updated"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      activity_type: [
        "session_booked",
        "session_completed",
        "session_cancelled",
        "profile_updated",
      ],
    },
  },
} as const
