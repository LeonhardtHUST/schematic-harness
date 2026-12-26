module choose #(parameter W=2, MODE=0)(
  input [W:1] A, input [0:W-1] B, output [W:1] Y
);
  genvar i;
  generate
    for (i=0; i<W; i=i+1) begin : lanes
      if (MODE == 0) begin : combine
        mix #(.N(i)) u (.a(A[W-i]), .b(B[i]), .z(Y[W-i]));
      end else begin : invert
        wire t;
        assign t = A[W-i] & B[i];
        not n(Y[W-i], t);
      end
    end
  endgenerate
endmodule

module mix #(parameter N=0)(input a,b, output z);
  wire [N:N] t;
  assign t[N] = a | b;
  assign z = ~t[N];
endmodule
