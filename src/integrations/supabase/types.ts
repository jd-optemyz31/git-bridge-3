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
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      api_audit_logs: {
        Row: {
          action: string
          client_id: string | null
          created_at: string
          id: string
          message: string | null
          status: string | null
          target_id: string | null
          target_type: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          client_id?: string | null
          created_at?: string
          id?: string
          message?: string | null
          status?: string | null
          target_id?: string | null
          target_type?: string | null
          user_id?: string | null
        }
        Update: {
          action?: string
          client_id?: string | null
          created_at?: string
          id?: string
          message?: string | null
          status?: string | null
          target_id?: string | null
          target_type?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "api_audit_logs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      app_users: {
        Row: {
          active: boolean
          created_at: string
          email: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          email: string
          updated_at?: string
          user_id: string
        }
        Update: {
          active?: boolean
          created_at?: string
          email?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      blast_analyses: {
        Row: {
          analysis_method: string | null
          attribution_uncertain_count: number
          blast_influenced_count: number
          broadcast_size: number
          cancelled_bookings_count: number
          classification_version: string
          client_id: string
          complimentary_aftercare_count: number
          confirmed_bookings_count: number
          created_at: string
          created_by_user_id: string | null
          date_end: string
          date_start: string
          direct_attributed_count: number
          existing_job_continuation_count: number
          id: string
          manual_review_count: number
          message_phrase: string
          needs_review_count: number
          negative_count: number
          neutral_count: number
          new_paid_bookings_count: number
          opt_out_count: number
          organic_unrelated_count: number
          positive_count: number
          pre_existing_count: number
          reanalyzed_from_id: string | null
          recipient_denominator_type: string
          reply_tag: string
          scheduled_count: number
          scheduling_pending_count: number
          summary: string | null
          tagged_contact_count: number
          total_replied_contacts: number
          updated_at: string
          warnings: NonNullable<Json>
          warranty_corrective_count: number
          workflow_name_or_id: string | null
        }
        ComputedFields: never
        Insert: {
          analysis_method?: string | null
          attribution_uncertain_count?: number
          blast_influenced_count?: number
          broadcast_size?: number
          cancelled_bookings_count?: number
          classification_version?: string
          client_id: string
          complimentary_aftercare_count?: number
          confirmed_bookings_count?: number
          created_at?: string
          created_by_user_id?: string | null
          date_end: string
          date_start: string
          direct_attributed_count?: number
          existing_job_continuation_count?: number
          id?: string
          manual_review_count?: number
          message_phrase: string
          needs_review_count?: number
          negative_count?: number
          neutral_count?: number
          new_paid_bookings_count?: number
          opt_out_count?: number
          organic_unrelated_count?: number
          positive_count?: number
          pre_existing_count?: number
          reanalyzed_from_id?: string | null
          recipient_denominator_type?: string
          reply_tag?: string
          scheduled_count?: number
          scheduling_pending_count?: number
          summary?: string | null
          tagged_contact_count?: number
          total_replied_contacts?: number
          updated_at?: string
          warnings?: NonNullable<Json>
          warranty_corrective_count?: number
          workflow_name_or_id?: string | null
        }
        Update: {
          analysis_method?: string | null
          attribution_uncertain_count?: number
          blast_influenced_count?: number
          broadcast_size?: number
          cancelled_bookings_count?: number
          classification_version?: string
          client_id?: string
          complimentary_aftercare_count?: number
          confirmed_bookings_count?: number
          created_at?: string
          created_by_user_id?: string | null
          date_end?: string
          date_start?: string
          direct_attributed_count?: number
          existing_job_continuation_count?: number
          id?: string
          manual_review_count?: number
          message_phrase?: string
          needs_review_count?: number
          negative_count?: number
          neutral_count?: number
          new_paid_bookings_count?: number
          opt_out_count?: number
          organic_unrelated_count?: number
          positive_count?: number
          pre_existing_count?: number
          reanalyzed_from_id?: string | null
          recipient_denominator_type?: string
          reply_tag?: string
          scheduled_count?: number
          scheduling_pending_count?: number
          summary?: string | null
          tagged_contact_count?: number
          total_replied_contacts?: number
          updated_at?: string
          warnings?: NonNullable<Json>
          warranty_corrective_count?: number
          workflow_name_or_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "blast_analyses_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "blast_analyses_reanalyzed_from_id_fkey"
            columns: ["reanalyzed_from_id"]
            isOneToOne: false
            referencedRelation: "blast_analyses"
            referencedColumns: ["id"]
          },
        ]
      }
      blast_job_messages: {
        Row: {
          contact_id: string
          created_at: string
          id: number
          job_id: string
          message: NonNullable<Json>
          message_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          contact_id: string
          created_at?: string
          id?: number
          job_id: string
          message: NonNullable<Json>
          message_id: string
          user_id?: string
        }
        Update: {
          contact_id?: string
          created_at?: string
          id?: number
          job_id?: string
          message?: NonNullable<Json>
          message_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "blast_job_messages_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "blast_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      blast_job_replies: {
        Row: {
          contact_id: string
          created_at: string
          id: number
          job_id: string
          reply: NonNullable<Json>
          user_id: string
        }
        ComputedFields: never
        Insert: {
          contact_id: string
          created_at?: string
          id?: number
          job_id: string
          reply: NonNullable<Json>
          user_id?: string
        }
        Update: {
          contact_id?: string
          created_at?: string
          id?: number
          job_id?: string
          reply?: NonNullable<Json>
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "blast_job_replies_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "blast_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      blast_jobs: {
        Row: {
          blast_analysis_id: string | null
          client_id: string
          created_at: string
          date_end: string | null
          date_start: string | null
          detail: string | null
          error: string | null
          id: string
          logs: NonNullable<Json>
          message_phrase: string | null
          percent: number
          phase: string | null
          phase_label: string | null
          progress: Json | null
          reanalyze_of_analysis_id: string | null
          reply_tag: string | null
          result: Json | null
          state: Json | null
          status: string
          updated_at: string
          user_id: string
          workflow_id: string | null
          workflow_name: string | null
        }
        ComputedFields: never
        Insert: {
          blast_analysis_id?: string | null
          client_id: string
          created_at?: string
          date_end?: string | null
          date_start?: string | null
          detail?: string | null
          error?: string | null
          id?: string
          logs?: NonNullable<Json>
          message_phrase?: string | null
          percent?: number
          phase?: string | null
          phase_label?: string | null
          progress?: Json | null
          reanalyze_of_analysis_id?: string | null
          reply_tag?: string | null
          result?: Json | null
          state?: Json | null
          status?: string
          updated_at?: string
          user_id: string
          workflow_id?: string | null
          workflow_name?: string | null
        }
        Update: {
          blast_analysis_id?: string | null
          client_id?: string
          created_at?: string
          date_end?: string | null
          date_start?: string | null
          detail?: string | null
          error?: string | null
          id?: string
          logs?: NonNullable<Json>
          message_phrase?: string | null
          percent?: number
          phase?: string | null
          phase_label?: string | null
          progress?: Json | null
          reanalyze_of_analysis_id?: string | null
          reply_tag?: string | null
          result?: Json | null
          state?: Json | null
          status?: string
          updated_at?: string
          user_id?: string
          workflow_id?: string | null
          workflow_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "blast_jobs_blast_analysis_id_fkey"
            columns: ["blast_analysis_id"]
            isOneToOne: false
            referencedRelation: "blast_analyses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "blast_jobs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "blast_jobs_reanalyze_of_analysis_id_fkey"
            columns: ["reanalyze_of_analysis_id"]
            isOneToOne: false
            referencedRelation: "blast_analyses"
            referencedColumns: ["id"]
          },
        ]
      }
      blast_reply_classifications: {
        Row: {
          analysis_method: string | null
          analysis_status: string | null
          analyzed: boolean
          appointment_date: string | null
          attribution_confidence: number | null
          attribution_evidence: string | null
          blast_analysis_id: string
          blast_assisted_booking: boolean
          blast_attribution: string
          blast_context_matched: boolean
          blast_generated_booking: boolean
          blast_sent_date: string | null
          booking_confidence: number | null
          booking_evidence: string | null
          classification: string
          confidence: number | null
          contact_id: string | null
          contact_name: string | null
          conversation_id: string | null
          corrected_at: string | null
          corrected_by_email: string | null
          corrected_by_user_id: string | null
          correction_reason: string | null
          created_at: string
          dnd_channel: string | null
          do_not_disturb: boolean
          evidence_excerpts: NonNullable<Json>
          evidence_message_ids: string | null
          exclusion_reason: string | null
          first_response_date: string | null
          history_incomplete: boolean
          history_warning: string | null
          id: string
          individual_bookings: NonNullable<Json>
          job_value: number | null
          job_value_status: string | null
          last_reply_date: string | null
          manual_review_flag: boolean
          manual_review_reason: string | null
          manually_corrected: boolean
          original_ai_classification: Json | null
          post_blast_summary: string | null
          pre_blast_context: string | null
          promotion_applied_to_existing_booking: boolean
          relevance_reason: string | null
          reply_confidence: number | null
          reply_subcategory: string | null
          review_status: string
          scheduled_service: boolean
          scheduling_status: string
          service_relevance: string | null
          service_requested: string | null
          service_type: string | null
          summary: string | null
          thread_message_count: number
          thread_snapshot: Json | null
          time_to_first_response_minutes: number | null
        }
        ComputedFields: never
        Insert: {
          analysis_method?: string | null
          analysis_status?: string | null
          analyzed?: boolean
          appointment_date?: string | null
          attribution_confidence?: number | null
          attribution_evidence?: string | null
          blast_analysis_id: string
          blast_assisted_booking?: boolean
          blast_attribution?: string
          blast_context_matched?: boolean
          blast_generated_booking?: boolean
          blast_sent_date?: string | null
          booking_confidence?: number | null
          booking_evidence?: string | null
          classification: string
          confidence?: number | null
          contact_id?: string | null
          contact_name?: string | null
          conversation_id?: string | null
          corrected_at?: string | null
          corrected_by_email?: string | null
          corrected_by_user_id?: string | null
          correction_reason?: string | null
          created_at?: string
          dnd_channel?: string | null
          do_not_disturb?: boolean
          evidence_excerpts?: NonNullable<Json>
          evidence_message_ids?: string | null
          exclusion_reason?: string | null
          first_response_date?: string | null
          history_incomplete?: boolean
          history_warning?: string | null
          id?: string
          individual_bookings?: NonNullable<Json>
          job_value?: number | null
          job_value_status?: string | null
          last_reply_date?: string | null
          manual_review_flag?: boolean
          manual_review_reason?: string | null
          manually_corrected?: boolean
          original_ai_classification?: Json | null
          post_blast_summary?: string | null
          pre_blast_context?: string | null
          promotion_applied_to_existing_booking?: boolean
          relevance_reason?: string | null
          reply_confidence?: number | null
          reply_subcategory?: string | null
          review_status?: string
          scheduled_service?: boolean
          scheduling_status?: string
          service_relevance?: string | null
          service_requested?: string | null
          service_type?: string | null
          summary?: string | null
          thread_message_count?: number
          thread_snapshot?: Json | null
          time_to_first_response_minutes?: number | null
        }
        Update: {
          analysis_method?: string | null
          analysis_status?: string | null
          analyzed?: boolean
          appointment_date?: string | null
          attribution_confidence?: number | null
          attribution_evidence?: string | null
          blast_analysis_id?: string
          blast_assisted_booking?: boolean
          blast_attribution?: string
          blast_context_matched?: boolean
          blast_generated_booking?: boolean
          blast_sent_date?: string | null
          booking_confidence?: number | null
          booking_evidence?: string | null
          classification?: string
          confidence?: number | null
          contact_id?: string | null
          contact_name?: string | null
          conversation_id?: string | null
          corrected_at?: string | null
          corrected_by_email?: string | null
          corrected_by_user_id?: string | null
          correction_reason?: string | null
          created_at?: string
          dnd_channel?: string | null
          do_not_disturb?: boolean
          evidence_excerpts?: NonNullable<Json>
          evidence_message_ids?: string | null
          exclusion_reason?: string | null
          first_response_date?: string | null
          history_incomplete?: boolean
          history_warning?: string | null
          id?: string
          individual_bookings?: NonNullable<Json>
          job_value?: number | null
          job_value_status?: string | null
          last_reply_date?: string | null
          manual_review_flag?: boolean
          manual_review_reason?: string | null
          manually_corrected?: boolean
          original_ai_classification?: Json | null
          post_blast_summary?: string | null
          pre_blast_context?: string | null
          promotion_applied_to_existing_booking?: boolean
          relevance_reason?: string | null
          reply_confidence?: number | null
          reply_subcategory?: string | null
          review_status?: string
          scheduled_service?: boolean
          scheduling_status?: string
          service_relevance?: string | null
          service_requested?: string | null
          service_type?: string | null
          summary?: string | null
          thread_message_count?: number
          thread_snapshot?: Json | null
          time_to_first_response_minutes?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "blast_reply_classifications_blast_analysis_id_fkey"
            columns: ["blast_analysis_id"]
            isOneToOne: false
            referencedRelation: "blast_analyses"
            referencedColumns: ["id"]
          },
        ]
      }
      clients: {
        Row: {
          active_pipeline_id: string | null
          active_pipeline_name: string | null
          clickup_task_id: string | null
          created_at: string
          created_by_user_id: string | null
          form_lead_tag: string
          ghl_location_id: string
          ghl_private_integration_token_encrypted: string | null
          ghl_private_integration_token_preview: string | null
          id: string
          name: string
          reply_stage_id: string | null
          reply_stage_name: string | null
          reply_stage_window_hours: number
          status: string
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active_pipeline_id?: string | null
          active_pipeline_name?: string | null
          clickup_task_id?: string | null
          created_at?: string
          created_by_user_id?: string | null
          form_lead_tag?: string
          ghl_location_id: string
          ghl_private_integration_token_encrypted?: string | null
          ghl_private_integration_token_preview?: string | null
          id?: string
          name: string
          reply_stage_id?: string | null
          reply_stage_name?: string | null
          reply_stage_window_hours?: number
          status?: string
          timezone?: string
          updated_at?: string
        }
        Update: {
          active_pipeline_id?: string | null
          active_pipeline_name?: string | null
          clickup_task_id?: string | null
          created_at?: string
          created_by_user_id?: string | null
          form_lead_tag?: string
          ghl_location_id?: string
          ghl_private_integration_token_encrypted?: string | null
          ghl_private_integration_token_preview?: string | null
          id?: string
          name?: string
          reply_stage_id?: string | null
          reply_stage_name?: string | null
          reply_stage_window_hours?: number
          status?: string
          timezone?: string
          updated_at?: string
        }
        Relationships: []
      }
      monthly_check_evidence: {
        Row: {
          created_at: string
          evidence_type: string
          id: string
          monthly_check_id: string
          raw_reference: string | null
          source: string | null
          summary: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          evidence_type: string
          id?: string
          monthly_check_id: string
          raw_reference?: string | null
          source?: string | null
          summary?: string | null
        }
        Update: {
          created_at?: string
          evidence_type?: string
          id?: string
          monthly_check_id?: string
          raw_reference?: string | null
          source?: string | null
          summary?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "monthly_check_evidence_monthly_check_id_fkey"
            columns: ["monthly_check_id"]
            isOneToOne: false
            referencedRelation: "monthly_checks"
            referencedColumns: ["id"]
          },
        ]
      }
      monthly_checks: {
        Row: {
          attribution_intact: string | null
          automations_firing: string | null
          blast_summary_id: string | null
          calls_answered: number
          calls_missed: number
          clickup_comment_id: string | null
          client_id: string
          created_at: string
          created_by_user_id: string | null
          date_end: string
          date_start: string
          generated_comment: string | null
          id: string
          issues: string | null
          leads_received: number
          next_month_focus: string | null
          posted_to_clickup: boolean
          routing_working: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attribution_intact?: string | null
          automations_firing?: string | null
          blast_summary_id?: string | null
          calls_answered?: number
          calls_missed?: number
          clickup_comment_id?: string | null
          client_id: string
          created_at?: string
          created_by_user_id?: string | null
          date_end: string
          date_start: string
          generated_comment?: string | null
          id?: string
          issues?: string | null
          leads_received?: number
          next_month_focus?: string | null
          posted_to_clickup?: boolean
          routing_working?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          attribution_intact?: string | null
          automations_firing?: string | null
          blast_summary_id?: string | null
          calls_answered?: number
          calls_missed?: number
          clickup_comment_id?: string | null
          client_id?: string
          created_at?: string
          created_by_user_id?: string | null
          date_end?: string
          date_start?: string
          generated_comment?: string | null
          id?: string
          issues?: string | null
          leads_received?: number
          next_month_focus?: string | null
          posted_to_clickup?: boolean
          routing_working?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "monthly_checks_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      routing_setups: {
        Row: {
          active: boolean
          client_id: string
          created_at: string
          expected_delay_minutes: number
          expected_phrase: string
          id: string
          staff_contact_id: string | null
          staff_phone_number: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          client_id: string
          created_at?: string
          expected_delay_minutes?: number
          expected_phrase?: string
          id?: string
          staff_contact_id?: string | null
          staff_phone_number?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          client_id?: string
          created_at?: string
          expected_delay_minutes?: number
          expected_phrase?: string
          id?: string
          staff_contact_id?: string | null
          staff_phone_number?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "routing_setups_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
    }
    Enums: {
      app_role: "admin" | "user"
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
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
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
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
      app_role: ["admin", "user"],
    },
  },
} as const
