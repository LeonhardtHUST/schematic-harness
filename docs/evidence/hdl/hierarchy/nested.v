// Two branches specialize the same pair of definitions at different widths.
module nested #(parameter integer W = 2)(
  input wire [W:0] A,
  input wire [0:W] B,
  output wire [W:0] Y
);
  lane #(.BITS(W)) low (.X(A[W-1:0]), .Z(Y[W-1:0]), .M(B[1:W]));
  lane #(.BITS(1)) high (.M(B[0]), .X(A[W]), .Z(Y[W]));
endmodule

module lane #(parameter BITS = 2)(
  input [BITS-1:0] X, M,
  output [BITS-1:0] Z
);
  wire [BITS-1:0] mixed;
  mix #(.LAST(BITS-1)) inner (.B(M), .Y(mixed), .A(X));
  assign Z = mixed & X;
endmodule

module mix #(parameter LAST = 1)(
  input [LAST:0] A, B,
  output [LAST:0] Y
);
  assign Y = A ^ B;
endmodule
