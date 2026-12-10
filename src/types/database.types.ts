
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "audit_log": {
                  Row: {
                    "action": string,"actor_id": string | null,"created_at": string,"details": NonNullable<Json>,"entity": string,"entity_id": string | null,"id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id"?: string | null,"created_at"?: string,"details"?: NonNullable<Json>,"entity": string,"entity_id"?: string | null,"id"?: never
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"created_at"?: string,"details"?: NonNullable<Json>,"entity"?: string,"entity_id"?: string | null,"id"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_log_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"categories": {
                  Row: {
                    "active": boolean,"color": string,"created_at": string,"id": number,"name": string,"personal_only": boolean,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"color": string,"created_at"?: string,"id"?: never,"name": string,"personal_only"?: boolean,"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"color"?: string,"created_at"?: string,"id"?: never,"name"?: string,"personal_only"?: boolean,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"flock_plan_blocks": {
                  Row: {
                    "created_at": string,"id": number,"minutes": number,"outlook_id": string | null,"outlook_removed": boolean,"plan_date": string,"score": number,"start_at": string,"status": string,"task_key": string,"task_title": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: never,"minutes": number,"outlook_id"?: string | null,"outlook_removed"?: boolean,"plan_date": string,"score": number,"start_at": string,"status"?: string,"task_key": string,"task_title"?: string | null,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: never,"minutes"?: number,"outlook_id"?: string | null,"outlook_removed"?: boolean,"plan_date"?: string,"score"?: number,"start_at"?: string,"status"?: string,"task_key"?: string,"task_title"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "flock_plan_blocks_user_id_plan_date_fkey"
      columns: ["user_id","plan_date"]
isOneToOne: false
      referencedRelation: "flock_plan_days"
      referencedColumns: ["user_id","plan_date"]
    }
                  ]
                },"flock_plan_days": {
                  Row: {
                    "complete": boolean,"created_at": string,"plan_date": string,"recalculated_at": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "complete"?: boolean,"created_at"?: string,"plan_date": string,"recalculated_at"?: string | null,"user_id": string
                  }
                  Update: {
                    "complete"?: boolean,"created_at"?: string,"plan_date"?: string,"recalculated_at"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "flock_plan_days_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"flock_settings": {
                  Row: {
                    "block_minutes": number,"lunch_end": number | null,"lunch_start": number | null,"notify_end": number | null,"notify_start": number | null,"reserve_pct": number,"updated_at": string,"user_id": string,"work_end": number,"work_start": number,"workdays": (number)[],"write_outlook": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "block_minutes"?: number,"lunch_end"?: number | null,"lunch_start"?: number | null,"notify_end"?: number | null,"notify_start"?: number | null,"reserve_pct"?: number,"updated_at"?: string,"user_id"?: string,"work_end"?: number,"work_start"?: number,"workdays"?: (number)[],"write_outlook"?: boolean
                  }
                  Update: {
                    "block_minutes"?: number,"lunch_end"?: number | null,"lunch_start"?: number | null,"notify_end"?: number | null,"notify_start"?: number | null,"reserve_pct"?: number,"updated_at"?: string,"user_id"?: string,"work_end"?: number,"work_start"?: number,"workdays"?: (number)[],"write_outlook"?: boolean
                  }
                  Relationships: [
                    {
      foreignKeyName: "flock_settings_user_id_fkey"
      columns: ["user_id"]
isOneToOne: true
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"flock_slips": {
                  Row: {
                    "block_id": number | null,"created_at": string,"id": number,"jira_comment_id": string | null,"jira_error": string | null,"jira_worklog_id": string | null,"minutes": number,"note": string | null,"outlook_id": string | null,"outlook_removed": boolean,"start_at": string,"task_key": string,"task_title": string | null,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "block_id"?: number | null,"created_at"?: string,"id"?: never,"jira_comment_id"?: string | null,"jira_error"?: string | null,"jira_worklog_id"?: string | null,"minutes": number,"note"?: string | null,"outlook_id"?: string | null,"outlook_removed"?: boolean,"start_at": string,"task_key": string,"task_title"?: string | null,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "block_id"?: number | null,"created_at"?: string,"id"?: never,"jira_comment_id"?: string | null,"jira_error"?: string | null,"jira_worklog_id"?: string | null,"minutes"?: number,"note"?: string | null,"outlook_id"?: string | null,"outlook_removed"?: boolean,"start_at"?: string,"task_key"?: string,"task_title"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "flock_slips_block_id_fkey"
      columns: ["block_id"]
isOneToOne: true
      referencedRelation: "flock_plan_blocks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "flock_slips_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"notifications": {
                  Row: {
                    "actor_id": string | null,"created_at": string,"data": NonNullable<Json>,"id": number,"kind": string,"read_at": string | null,"reminder_id": number | null,"reminder_title": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"created_at"?: string,"data"?: NonNullable<Json>,"id"?: never,"kind": string,"read_at"?: string | null,"reminder_id"?: number | null,"reminder_title": string,"user_id": string
                  }
                  Update: {
                    "actor_id"?: string | null,"created_at"?: string,"data"?: NonNullable<Json>,"id"?: never,"kind"?: string,"read_at"?: string | null,"reminder_id"?: number | null,"reminder_title"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notifications_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_reminder_id_fkey"
      columns: ["reminder_id"]
isOneToOne: false
      referencedRelation: "reminders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"outlook_alert_overrides": {
                  Row: {
                    "event_key": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "event_key": string,"user_id": string
                  }
                  Update: {
                    "event_key"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "outlook_alert_overrides_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"outlook_alerts": {
                  Row: {
                    "armed_at": string,"event_key": string,"fired_for": string | null,"minutes_before": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "armed_at"?: string,"event_key": string,"fired_for"?: string | null,"minutes_before": number,"user_id": string
                  }
                  Update: {
                    "armed_at"?: string,"event_key"?: string,"fired_for"?: string | null,"minutes_before"?: number,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "outlook_alerts_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"outlook_events": {
                  Row: {
                    "all_day": boolean,"attendees": NonNullable<Json>,"end_at": string,"event_key": string,"id": number,"is_cancelled": boolean,"is_recurring": boolean,"item_id": string,"join_url": string | null,"location": string | null,"my_response": string | null,"organizer_email": string | null,"organizer_name": string | null,"reminder_minutes": number | null,"show_as": string | null,"start_at": string,"subject": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "all_day"?: boolean,"attendees"?: NonNullable<Json>,"end_at": string,"event_key": string,"id"?: never,"is_cancelled"?: boolean,"is_recurring"?: boolean,"item_id": string,"join_url"?: string | null,"location"?: string | null,"my_response"?: string | null,"organizer_email"?: string | null,"organizer_name"?: string | null,"reminder_minutes"?: number | null,"show_as"?: string | null,"start_at": string,"subject"?: string,"user_id": string
                  }
                  Update: {
                    "all_day"?: boolean,"attendees"?: NonNullable<Json>,"end_at"?: string,"event_key"?: string,"id"?: never,"is_cancelled"?: boolean,"is_recurring"?: boolean,"item_id"?: string,"join_url"?: string | null,"location"?: string | null,"my_response"?: string | null,"organizer_email"?: string | null,"organizer_name"?: string | null,"reminder_minutes"?: number | null,"show_as"?: string | null,"start_at"?: string,"subject"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "outlook_events_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"outlook_links": {
                  Row: {
                    "checked_at": string | null,"created_at": string,"email": string,"refreshed_at": string | null,"status": string,"status_detail": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "checked_at"?: string | null,"created_at"?: string,"email": string,"refreshed_at"?: string | null,"status"?: string,"status_detail"?: string | null,"user_id": string
                  }
                  Update: {
                    "checked_at"?: string | null,"created_at"?: string,"email"?: string,"refreshed_at"?: string | null,"status"?: string,"status_detail"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "outlook_links_user_id_fkey"
      columns: ["user_id"]
isOneToOne: true
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "active": boolean,"color": string,"created_at": string,"flock_access": boolean,"full_name": string,"general_access": boolean,"id": string,"must_change_password": boolean,"role": Database["public"]['Enums']["user_role"],"theme": string,"updated_at": string,"username": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"color": string,"created_at"?: string,"flock_access"?: boolean,"full_name": string,"general_access"?: boolean,"id": string,"must_change_password"?: boolean,"role"?: Database["public"]['Enums']["user_role"],"theme"?: string,"updated_at"?: string,"username": string
                  }
                  Update: {
                    "active"?: boolean,"color"?: string,"created_at"?: string,"flock_access"?: boolean,"full_name"?: string,"general_access"?: boolean,"id"?: string,"must_change_password"?: boolean,"role"?: Database["public"]['Enums']["user_role"],"theme"?: string,"updated_at"?: string,"username"?: string
                  }
                  Relationships: [
                    
                  ]
                },"reminder_alerts": {
                  Row: {
                    "armed_at": string,"fired_for": string | null,"minutes_before": number,"reminder_id": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "armed_at"?: string,"fired_for"?: string | null,"minutes_before": number,"reminder_id": number,"user_id": string
                  }
                  Update: {
                    "armed_at"?: string,"fired_for"?: string | null,"minutes_before"?: number,"reminder_id"?: number,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reminder_alerts_reminder_id_fkey"
      columns: ["reminder_id"]
isOneToOne: false
      referencedRelation: "reminders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reminder_alerts_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"reminder_decisions": {
                  Row: {
                    "alerts": (number)[],"all_day": boolean,"category_id": number | null,"created_at": string,"decision": string | null,"description": string | null,"end_at": string | null,"former_owner_id": string | null,"id": number,"kept_reminder_id": number | null,"location": string | null,"note": string | null,"outlook_organizer": string | null,"reason": string,"reminder_id": number | null,"resolved_at": string | null,"start_at": string,"title": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "alerts"?: (number)[],"all_day": boolean,"category_id"?: number | null,"created_at"?: string,"decision"?: string | null,"description"?: string | null,"end_at"?: string | null,"former_owner_id"?: string | null,"id"?: never,"kept_reminder_id"?: number | null,"location"?: string | null,"note"?: string | null,"outlook_organizer"?: string | null,"reason": string,"reminder_id"?: number | null,"resolved_at"?: string | null,"start_at": string,"title": string,"user_id": string
                  }
                  Update: {
                    "alerts"?: (number)[],"all_day"?: boolean,"category_id"?: number | null,"created_at"?: string,"decision"?: string | null,"description"?: string | null,"end_at"?: string | null,"former_owner_id"?: string | null,"id"?: never,"kept_reminder_id"?: number | null,"location"?: string | null,"note"?: string | null,"outlook_organizer"?: string | null,"reason"?: string,"reminder_id"?: number | null,"resolved_at"?: string | null,"start_at"?: string,"title"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reminder_decisions_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reminder_decisions_former_owner_id_fkey"
      columns: ["former_owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reminder_decisions_kept_reminder_id_fkey"
      columns: ["kept_reminder_id"]
isOneToOne: false
      referencedRelation: "reminders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reminder_decisions_reminder_id_fkey"
      columns: ["reminder_id"]
isOneToOne: false
      referencedRelation: "reminders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reminder_decisions_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"reminder_participants": {
                  Row: {
                    "added_at": string,"reminder_id": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_at"?: string,"reminder_id": number,"user_id": string
                  }
                  Update: {
                    "added_at"?: string,"reminder_id"?: number,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reminder_participants_reminder_id_fkey"
      columns: ["reminder_id"]
isOneToOne: false
      referencedRelation: "reminders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reminder_participants_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"reminders": {
                  Row: {
                    "all_day": boolean,"category_id": number,"created_at": string,"description": string | null,"end_at": string | null,"id": number,"is_general": boolean,"location": string | null,"note": string | null,"owner_id": string,"start_at": string,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "all_day"?: boolean,"category_id": number,"created_at"?: string,"description"?: string | null,"end_at"?: string | null,"id"?: never,"is_general"?: boolean,"location"?: string | null,"note"?: string | null,"owner_id"?: string,"start_at": string,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "all_day"?: boolean,"category_id"?: number,"created_at"?: string,"description"?: string | null,"end_at"?: string | null,"id"?: never,"is_general"?: boolean,"location"?: string | null,"note"?: string | null,"owner_id"?: string,"start_at"?: string,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reminders_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reminders_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "admin_delete_category":
{ Args: { "p_category_id": number }; Returns: string
                           },
"admin_flag_password_reset":
{ Args: { "p_user_id": string }; Returns: undefined
                           },
"admin_request_outlook_sync":
{ Args: { "p_user_id"?: string }; Returns: undefined
                           },
"admin_set_outlook_email":
{ Args: { "p_email": string,"p_user_id": string }; Returns: undefined
                           },
"admin_set_username":
{ Args: { "p_user_id": string,"p_username": string }; Returns: undefined
                           },
"admin_update_user":
{ Args: { "p_active": boolean,"p_color": string,"p_flock_access"?: boolean,"p_full_name": string,"p_general_access"?: boolean,"p_role": Database["public"]['Enums']["user_role"],"p_user_id": string }; Returns: undefined
                           },
"calendar_outlook_events":
{ Args: { "p_from": string,"p_to": string,"p_user_ids": (string)[] }; Returns: {
              "all_day": boolean,
"attendees": NonNullable<Json>,
"end_at": string,
"event_key": string,
"id": number,
"is_cancelled": boolean,
"is_recurring": boolean,
"item_id": string,
"join_url": string | null,
"location": string | null,
"my_response": string | null,
"organizer_email": string | null,
"organizer_name": string | null,
"reminder_minutes": number | null,
"show_as": string | null,
"start_at": string,
"subject": string,
"user_id": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "outlook_events"
        isOneToOne: false
        isSetofReturn: true
      } },
"calendar_reminders":
{ Args: { "p_from": string,"p_to": string,"p_user_ids": (string)[] }; Returns: {
              "all_day": boolean,
"category_id": number,
"created_at": string,
"description": string | null,
"end_at": string | null,
"id": number,
"is_general": boolean,
"location": string | null,
"note": string | null,
"owner_id": string,
"start_at": string,
"title": string,
"updated_at": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "reminders"
        isOneToOne: false
        isSetofReturn: true
      } },
"complete_password_change":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"flock_auto_plan_claim":
{ Args: { "p_limit"?: number,"p_now"?: string }; Returns: {
              "plan_date": string,"user_id": string
            }[]
                           },
"flock_auto_plan_context":
{ Args: { "p_date": string,"p_user_id": string }; Returns: Json
                           },
"flock_auto_plan_result":
{ Args: { "p_date": string,"p_error"?: string,"p_user_id": string }; Returns: undefined
                           },
"flock_auto_save_plan":
{ Args: { "p_blocks": Json,"p_date": string,"p_drop_keys"?: (string)[],"p_user_id": string }; Returns: boolean
                           },
"flock_delete_jira":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"flock_fill_titles":
{ Args: { "p_titles": Json }; Returns: number
                           },
"flock_jira_credentials":
{ Args: { "p_user_id": string }; Returns: {
              "email": string,"site": string,"token": string
            }[]
                           },
"flock_jira_report":
{ Args: { "p_account_name": string,"p_detail": string,"p_status": string,"p_user_id": string }; Returns: undefined
                           },
"flock_jira_status":
{ Args: Record<PropertyKey, never>; Returns: {
              "account_name": string,"checked_at": string,"email": string,"site": string,"status": string,"status_detail": string,"updated_at": string
            }[]
                           },
"flock_outlook_save":
{ Args: { "p_cleaned"?: boolean,"p_results": Json,"p_user_id": string }; Returns: undefined
                           },
"flock_outlook_targets":
{ Args: Record<PropertyKey, never>; Returns: {
              "blocks": Json,"email": string,"since": string,"slips": Json,"slips_since": string,"user_id": string
            }[]
                           },
"flock_save_jira":
{ Args: { "p_email": string,"p_site": string,"p_token": string }; Returns: undefined
                           },
"flock_save_plan":
{ Args: { "p_blocks": Json,"p_date": string,"p_drop_keys"?: (string)[],"p_replace_from"?: string }; Returns: boolean
                           },
"flock_slip_jira":
{ Args: { "p_comment_id"?: string,"p_error": string,"p_slip_id": number,"p_user_id": string,"p_worklog_id": string }; Returns: undefined
                           },
"flock_slip_put":
{ Args: { "p_block_id": number,"p_minutes": number,"p_note": string,"p_slip_id": number,"p_start_at": string,"p_task_key": string,"p_task_title": string,"p_user_id": string }; Returns: {
              "block_id": number | null,
"created_at": string,
"id": number,
"jira_comment_id": string | null,
"jira_error": string | null,
"jira_worklog_id": string | null,
"minutes": number,
"note": string | null,
"outlook_id": string | null,
"outlook_removed": boolean,
"start_at": string,
"task_key": string,
"task_title": string | null,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "flock_slips"
        isOneToOne: true
        isSetofReturn: false
      } },
"flock_slip_remove":
{ Args: { "p_slip_id": number,"p_user_id": string }; Returns: {
              "block_id": number | null,
"created_at": string,
"id": number,
"jira_comment_id": string | null,
"jira_error": string | null,
"jira_worklog_id": string | null,
"minutes": number,
"note": string | null,
"outlook_id": string | null,
"outlook_removed": boolean,
"start_at": string,
"task_key": string,
"task_title": string | null,
"updated_at": string,
"user_id": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "flock_slips"
        isOneToOne: false
        isSetofReturn: true
      } },
"flock_user_has_access":
{ Args: { "p_user_id": string }; Returns: boolean
                           },
"outlook_agent_checkin":
{ Args: { "p_host": string,"p_version": string }; Returns: undefined
                           },
"outlook_agent_status":
{ Args: Record<PropertyKey, never>; Returns: {
              "seen_at": string,"version": string
            }[]
                           },
"outlook_save_result":
{ Args: { "p_detail"?: string,"p_events"?: Json,"p_full"?: boolean,"p_status": string,"p_sync_state"?: string,"p_user_id": string,"p_window_to"?: string }; Returns: undefined
                           },
"outlook_sync_targets":
{ Args: { "p_user_id"?: string }; Returns: {
              "email": string,"needs_full": boolean,"sync_state": string,"user_id": string
            }[]
                           },
"resolve_reminder_decision":
{ Args: { "p_id": number,"p_keep": boolean }; Returns: number
                           },
"save_reminder":
{ Args: { "p_alerts"?: (number)[],"p_all_day": boolean,"p_category_id": number,"p_description": string,"p_end_at": string,"p_id": number,"p_is_general"?: boolean,"p_location": string,"p_note": string,"p_participants": (string)[],"p_start_at": string,"p_title": string }; Returns: number
                           },
"search_outlook_events":
{ Args: { "p_limit"?: number,"p_query": string,"p_user_ids": (string)[] }; Returns: {
              "all_day": boolean,
"attendees": NonNullable<Json>,
"end_at": string,
"event_key": string,
"id": number,
"is_cancelled": boolean,
"is_recurring": boolean,
"item_id": string,
"join_url": string | null,
"location": string | null,
"my_response": string | null,
"organizer_email": string | null,
"organizer_name": string | null,
"reminder_minutes": number | null,
"show_as": string | null,
"start_at": string,
"subject": string,
"user_id": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "outlook_events"
        isOneToOne: false
        isSetofReturn: true
      } },
"search_reminders":
{ Args: { "p_limit"?: number,"p_query": string,"p_user_ids": (string)[] }; Returns: {
              "all_day": boolean,
"category_id": number,
"created_at": string,
"description": string | null,
"end_at": string | null,
"id": number,
"is_general": boolean,
"location": string | null,
"note": string | null,
"owner_id": string,
"start_at": string,
"title": string,
"updated_at": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "reminders"
        isOneToOne: false
        isSetofReturn: true
      } },
"set_my_theme":
{ Args: { "p_theme": string }; Returns: undefined
                           },
"set_outlook_alerts":
{ Args: { "p_event_key": string,"p_minutes": (number)[] }; Returns: undefined
                           },
"set_reminder_alerts":
{ Args: { "p_minutes": (number)[],"p_reminder_id": number }; Returns: undefined
                           }
          }
          Enums: {
            "user_role": "admin"|"user"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            "user_role": ["admin", "user"]
          }
        }
} as const
