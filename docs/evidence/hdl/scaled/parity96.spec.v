module parity_ref(input X0,X1,X2,X3,X4,X5,X6,X7,X8,X9,X10,X11,X12,X13,X14,X15,X16,X17,X18,X19,X20,X21,X22,X23,X24,X25,X26,X27,X28,X29,X30,X31,X32,X33,X34,X35,X36,X37,X38,X39,X40,X41,X42,X43,X44,X45,X46,X47,X48,X49,X50,X51,X52,X53,X54,X55,X56,X57,X58,X59,X60,X61,X62,X63,X64,X65,X66,X67,X68,X69,X70,X71,X72,X73,X74,X75,X76,X77,X78,X79,X80,X81,X82,X83,X84,X85,X86,X87,X88,X89,X90,X91,X92,X93,X94,X95,output odd,even);
wire p0 = (((X7 ^ X6) ^ (X5 ^ X4)) ^ ((X3 ^ X2) ^ (X1 ^ X0)));
wire p1 = (((X15 ^ X14) ^ (X13 ^ X12)) ^ ((X11 ^ X10) ^ (X9 ^ X8)));
wire p2 = (((X23 ^ X22) ^ (X21 ^ X20)) ^ ((X19 ^ X18) ^ (X17 ^ X16)));
wire p3 = (((X31 ^ X30) ^ (X29 ^ X28)) ^ ((X27 ^ X26) ^ (X25 ^ X24)));
wire p4 = (((X39 ^ X38) ^ (X37 ^ X36)) ^ ((X35 ^ X34) ^ (X33 ^ X32)));
wire p5 = (((X47 ^ X46) ^ (X45 ^ X44)) ^ ((X43 ^ X42) ^ (X41 ^ X40)));
wire p6 = (((X55 ^ X54) ^ (X53 ^ X52)) ^ ((X51 ^ X50) ^ (X49 ^ X48)));
wire p7 = (((X63 ^ X62) ^ (X61 ^ X60)) ^ ((X59 ^ X58) ^ (X57 ^ X56)));
wire p8 = (((X71 ^ X70) ^ (X69 ^ X68)) ^ ((X67 ^ X66) ^ (X65 ^ X64)));
wire p9 = (((X79 ^ X78) ^ (X77 ^ X76)) ^ ((X75 ^ X74) ^ (X73 ^ X72)));
wire p10 = (((X87 ^ X86) ^ (X85 ^ X84)) ^ ((X83 ^ X82) ^ (X81 ^ X80)));
wire p11 = (((X95 ^ X94) ^ (X93 ^ X92)) ^ ((X91 ^ X90) ^ (X89 ^ X88)));
wire upper = ((p11 ^ (p10 ^ p9)) ^ (p8 ^ (p7 ^ p6)));
wire lower = ((p5 ^ (p4 ^ p3)) ^ (p2 ^ (p1 ^ p0)));
assign odd = upper ^ lower;
assign even = ~(lower ^ upper);
endmodule
