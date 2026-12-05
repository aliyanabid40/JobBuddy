-- Migration 024: Mock Interview Sessions and Questions (Feature 5)

CREATE TABLE IF NOT EXISTS public.mock_interview_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    job_id UUID,
    job_title TEXT NOT NULL,
    company TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed', 'abandoned')),
    current_question_index INTEGER NOT NULL DEFAULT 0,
    total_questions INTEGER NOT NULL DEFAULT 5,
    overall_score INTEGER CHECK (overall_score >= 0 AND overall_score <= 100),
    feedback_summary TEXT,
    strengths TEXT[] DEFAULT '{}',
    improvements TEXT[] DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.mock_interview_questions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES public.mock_interview_sessions(id) ON DELETE CASCADE,
    question_index INTEGER NOT NULL,
    question TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('technical', 'behavioral', 'situational', 'role_fit')),
    ideal_answer TEXT NOT NULL,
    key_points_to_cover TEXT[] DEFAULT '{}',
    user_answer TEXT,
    score INTEGER CHECK (score >= 0 AND score <= 100),
    feedback TEXT,
    answered_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    UNIQUE(session_id, question_index)
);

CREATE INDEX IF NOT EXISTS idx_interview_sessions_user ON public.mock_interview_sessions(user_id, status);
CREATE INDEX IF NOT EXISTS idx_interview_questions_session ON public.mock_interview_questions(session_id, question_index);

-- Enable Row Level Security
ALTER TABLE public.mock_interview_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mock_interview_questions ENABLE ROW LEVEL SECURITY;

-- Sessions RLS Policies
CREATE POLICY "Users can view their own interview sessions"
    ON public.mock_interview_sessions FOR SELECT
    USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own interview sessions"
    ON public.mock_interview_sessions FOR INSERT
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own interview sessions"
    ON public.mock_interview_sessions FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

-- Questions RLS Policies
CREATE POLICY "Users can view questions of their own sessions"
    ON public.mock_interview_questions FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM public.mock_interview_sessions s
            WHERE s.id = mock_interview_questions.session_id
            AND s.user_id = auth.uid()
        )
    );

CREATE POLICY "Users can insert questions to their own sessions"
    ON public.mock_interview_questions FOR INSERT
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.mock_interview_sessions s
            WHERE s.id = mock_interview_questions.session_id
            AND s.user_id = auth.uid()
        )
    );

CREATE POLICY "Users can update questions of their own sessions"
    ON public.mock_interview_questions FOR UPDATE
    USING (
        EXISTS (
            SELECT 1 FROM public.mock_interview_sessions s
            WHERE s.id = mock_interview_questions.session_id
            AND s.user_id = auth.uid()
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.mock_interview_sessions s
            WHERE s.id = mock_interview_questions.session_id
            AND s.user_id = auth.uid()
        )
    );
