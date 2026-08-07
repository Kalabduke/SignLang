import 'package:flutter/material.dart';

/// SignLang — Phase 0 shell.
/// The recognition + teaching pipelines land in Phases 1/2 (web) and 5 (mobile).
void main() {
  runApp(const SignLangApp());
}

class SignLangApp extends StatelessWidget {
  const SignLangApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'SignLang',
      debugShowCheckedModeBanner: false,
      theme: ThemeData.dark(useMaterial3: true).copyWith(
        scaffoldBackgroundColor: const Color(0xFF0E0D0B),
        colorScheme: const ColorScheme.dark(
          primary: Color(0xFF9ADBFF),
          onPrimary: Color(0xFF0A0A0A),
          surface: Color(0xFF12110E),
          onSurface: Color(0xFFF2EFE9),
        ),
      ),
      home: const HomeScreen(),
    );
  }
}

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  int _tab = 0; // 0 = Sign → Text, 1 = Text → Sign

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // Header
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 16, 20, 12),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text(
                    'SignLang.',
                    style: TextStyle(
                      fontSize: 20,
                      fontWeight: FontWeight.w900,
                      letterSpacing: 1.2,
                      color: Color(0xFF9ADBFF),
                    ),
                  ),
                  Text(
                    'ASL → EthSL',
                    style: TextStyle(
                      fontSize: 10,
                      fontWeight: FontWeight.w700,
                      letterSpacing: 2,
                      color: Colors.white.withOpacity(0.45),
                    ),
                  ),
                ],
              ),
            ),
            // Mode switch
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 20),
              child: Row(
                children: [
                  _tabButton(0, 'Sign → Text'),
                  _tabButton(1, 'Text → Sign'),
                ],
              ),
            ),
            const SizedBox(height: 20),
            // Panel
            Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 20),
                child: _tab == 0 ? _recognizePanel() : _teachPanel(),
              ),
            ),
            // Footer
            Padding(
              padding: const EdgeInsets.all(16),
              child: Text(
                'Phase 0 · On-device · Private',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 10,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 2,
                  color: Colors.white.withOpacity(0.35),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _tabButton(int index, String label) {
    final active = _tab == index;
    return Expanded(
      child: GestureDetector(
        onTap: () => setState(() => _tab = index),
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 12),
          decoration: BoxDecoration(
            color: active ? const Color(0xFF9ADBFF) : Colors.transparent,
            border: Border.all(color: Colors.white.withOpacity(0.15)),
          ),
          child: Text(
            label,
            textAlign: TextAlign.center,
            style: TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w800,
              letterSpacing: 2,
              color: active ? const Color(0xFF0A0A0A) : Colors.white70,
            ),
          ),
        ),
      ),
    );
  }

  Widget _recognizePanel() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Text(
          'CAMERA → TEXT',
          style: TextStyle(
            fontSize: 14,
            fontWeight: FontWeight.w800,
            letterSpacing: 2,
          ),
        ),
        const SizedBox(height: 6),
        Text(
          'Hand tracking + recognition lands in Phase 1.',
          style: TextStyle(
            fontSize: 13,
            color: Colors.white.withOpacity(0.6),
          ),
        ),
        const SizedBox(height: 20),
        Expanded(
          child: Container(
            decoration: BoxDecoration(
              color: const Color(0xFF12110E),
              border: Border.all(color: Colors.white.withOpacity(0.12)),
            ),
            child: const Center(
              child: Text(
                'CAMERA PREVIEW\ncoming in Phase 1',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 3,
                  color: Colors.white38,
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }

  Widget _teachPanel() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Text(
          'TEXT → SIGN',
          style: TextStyle(
            fontSize: 14,
            fontWeight: FontWeight.w800,
            letterSpacing: 2,
          ),
        ),
        const SizedBox(height: 6),
        Text(
          'Dictionary, sign player and finger-spelling land in Phase 2.',
          style: TextStyle(
            fontSize: 13,
            color: Colors.white.withOpacity(0.6),
          ),
        ),
        const SizedBox(height: 20),
        Expanded(
          child: Container(
            decoration: BoxDecoration(
              color: const Color(0xFF12110E),
              border: Border.all(color: Colors.white.withOpacity(0.12)),
            ),
            child: const Center(
              child: Text(
                'SIGN PLAYER\ncoming in Phase 2',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 3,
                  color: Colors.white38,
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}
